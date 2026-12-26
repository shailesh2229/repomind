"""Conversations: threads, messages, streamed answers, stop, regenerate, feedback, export."""

from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from sse_starlette.sse import EventSourceResponse

from ..answer import service
from ..answer.providers import describe
from ..config import settings
from ..db import get_session, session_scope
from ..deps import RateLimiter, visitor_id
from ..models import Message, Repository, Thread

router = APIRouter()
ask_limit = RateLimiter(settings.requests_per_visitor_per_hour, 3600)


def thread_dict(t: Thread, with_messages: bool = False) -> dict:
    d = {
        "id": t.id,
        "repository_id": t.repository_id,
        "revision_id": t.revision_id,
        "title": t.title,
        "created_at": t.created_at.isoformat(),
        "updated_at": t.updated_at.isoformat(),
    }
    if with_messages:
        d["messages"] = [service.serialize_message(m) for m in t.messages]
    return d


def _thread(s: Session, thread_id: str, visitor: str) -> Thread:
    t = s.get(Thread, thread_id)
    if t is None or t.visitor_id != visitor:  # other visitors' threads are invisible, not forbidden
        raise HTTPException(404, "Conversation not found.")
    return t


def _message(s: Session, message_id: str, visitor: str) -> Message:
    m = s.get(Message, message_id)
    if m is None:
        raise HTTPException(404, "Message not found.")
    _thread(s, m.thread_id, visitor)
    return m


@router.get("/providers")
def providers():
    from ..answer.providers import pick

    return {"default": settings.default_provider, "auto": pick(None), "providers": describe()}


class ThreadIn(BaseModel):
    repository_id: int


@router.post("/threads", status_code=201)
def create_thread(body: ThreadIn, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    repo = s.get(Repository, body.repository_id)
    if repo is None:
        raise HTTPException(404, "Repository not found.")
    if repo.active_revision_id is None:
        raise HTTPException(409, "This repository hasn't finished indexing yet.")
    t = Thread(visitor_id=visitor, repository_id=repo.id, revision_id=repo.active_revision_id)
    s.add(t)
    s.flush()
    return thread_dict(t, with_messages=True)


@router.get("/threads")
def list_threads(repository_id: int | None = None, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    stmt = select(Thread).where(Thread.visitor_id == visitor)
    if repository_id:
        stmt = stmt.where(Thread.repository_id == repository_id)
    rows = s.scalars(stmt.order_by(Thread.updated_at.desc()).limit(100)).all()
    return [thread_dict(t) for t in rows]


@router.get("/threads/{thread_id}")
def get_thread(thread_id: str, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    return thread_dict(_thread(s, thread_id, visitor), with_messages=True)


class ThreadPatch(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)


@router.patch("/threads/{thread_id}")
def rename_thread(thread_id: str, body: ThreadPatch, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    t = _thread(s, thread_id, visitor)
    t.title = body.title.strip()
    return thread_dict(t)


@router.delete("/threads/{thread_id}", status_code=204)
def delete_thread(thread_id: str, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    s.delete(_thread(s, thread_id, visitor))


@router.get("/threads/{thread_id}/export", response_class=PlainTextResponse)
def export_thread(thread_id: str, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    t = _thread(s, thread_id, visitor)
    repo = s.get(Repository, t.repository_id)
    from ..models import Revision

    rev = s.get(Revision, t.revision_id)
    lines = [f"# {t.title}", "", f"Repository: [{repo.full_name}]({repo.html_url}) at `{rev.commit_sha[:7]}`", ""]
    for m in t.messages:
        if m.role == "user":
            lines += [f"## Q: {m.content}", ""]
        else:
            lines += [m.content, ""]
            if m.citations:
                lines.append("**Sources**")
                for c in m.citations:
                    lines.append(f"- [{c.evidence_id}] [{c.path} L{c.start_line}-L{c.end_line}]({c.url})")
                lines.append("")
            meta = [x for x in (m.provider and f"{m.provider}", m.model, m.duration_ms and f"{m.duration_ms / 1000:.1f}s") if x]
            if meta:
                lines += [f"_{' · '.join(meta)}_", ""]
    return PlainTextResponse("\n".join(lines), media_type="text/markdown",
                             headers={"Content-Disposition": f'attachment; filename="repomind-{t.id[:8]}.md"'})


class AskIn(BaseModel):
    content: str = Field(..., min_length=1)
    provider: str | None = Field(None, pattern="^(auto|anthropic|local|extractive)$")
    fresh: bool = False  # skip the answer cache (used by the eval so timings are honest)


@router.post("/threads/{thread_id}/messages", status_code=202)
def ask(thread_id: str, body: AskIn, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    question = body.content.strip()
    if not question:
        raise HTTPException(422, "Ask a question.")
    if len(question) > settings.max_question_chars:
        raise HTTPException(422, f"Questions are limited to {settings.max_question_chars} characters.")
    t = _thread(s, thread_id, visitor)
    busy = s.scalar(select(Message.id).where(Message.thread_id == t.id, Message.status == "streaming"))
    if busy and service.get_run(busy) and not service.get_run(busy).done:
        raise HTTPException(409, "An answer is still being written in this conversation. Stop it first.")
    ask_limit.check(visitor)
    if t.title == "New conversation":
        t.title = question[:80] + ("…" if len(question) > 80 else "")
    user = Message(thread_id=t.id, role="user", content=question)
    s.add(user)
    s.flush()
    asst = Message(thread_id=t.id, role="assistant", content="", status="streaming")
    s.add(asst)
    s.flush()
    from ..models import now

    asst.created_at = now()  # strictly after the question
    t.updated_at = now()
    s.commit()
    service.start(asst.id, body.provider, fresh=body.fresh)
    return {"user": service.serialize_message(user), "assistant": service.serialize_message(asst)}


class RegenIn(BaseModel):
    provider: str | None = Field(None, pattern="^(auto|anthropic|local|extractive)$")


@router.post("/messages/{message_id}/regenerate", status_code=202)
def regenerate(message_id: str, body: RegenIn | None = None, visitor: str = Depends(visitor_id),
               s: Session = Depends(get_session, scope="function")):
    m = _message(s, message_id, visitor)
    if m.role != "assistant":
        raise HTTPException(422, "Only answers can be regenerated.")
    run = service.get_run(m.id)
    if run and not run.done:
        raise HTTPException(409, "This answer is still being written.")
    ask_limit.check(visitor)
    created = m.created_at
    thread_id = m.thread_id
    s.delete(m)
    s.flush()
    new = Message(thread_id=thread_id, role="assistant", content="", status="streaming", created_at=created)
    s.add(new)
    s.commit()
    service.start(new.id, body.provider if body else None, fresh=True)
    return {"assistant": service.serialize_message(new), "replaced": message_id}


@router.post("/messages/{message_id}/cancel")
def cancel(message_id: str, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    _message(s, message_id, visitor)
    return {"canceled": service.cancel(message_id)}


class FeedbackIn(BaseModel):
    value: str | None = Field(None, pattern="^(up|down)$")


@router.post("/messages/{message_id}/feedback")
def feedback(message_id: str, body: FeedbackIn, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    m = _message(s, message_id, visitor)
    m.feedback = body.value
    return {"feedback": m.feedback}


@router.get("/messages/{message_id}/events")
async def message_events(message_id: str, after: int = 0, visitor: str = Depends(visitor_id)):
    """SSE stream of one answer: status, retrieval, token…, then done or error. Resume with ?after=<last id>."""
    with session_scope() as s:
        m = _message(s, message_id, visitor)
        status = m.status
        payload = service.serialize_message(m)

    run = service.get_run(message_id)

    async def gen():
        if run is None:
            finished = payload if status != "streaming" else None
            while finished is None:  # another copy of the API is writing it, or that copy died
                finished = await asyncio.to_thread(service.poll, message_id)
                if finished is None:
                    await asyncio.sleep(0.3)
            if status == "streaming" and finished["status"] == "failed":
                yield {"event": "error", "data": json.dumps({"message": f"{finished['error']} Regenerate to try again.", "message_obj": finished})}
            else:
                yield {"event": "done", "id": "0", "data": json.dumps(finished)}
            return
        seq = after
        while True:
            batch = await asyncio.to_thread(run.wait_after, seq, 10.0)
            for n, event, data in batch:
                seq = n
                yield {"event": event, "id": str(n), "data": json.dumps(data)}
                if event in ("done", "error"):
                    return
            if run.done and seq >= len(run.events):
                return

    return EventSourceResponse(gen(), ping=10)
