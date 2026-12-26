"""Repositories, import preview, jobs, files, search, graph and stats."""

from __future__ import annotations

import asyncio
import json
import posixpath
from collections import Counter

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from sse_starlette.sse import EventSourceResponse

from .. import github, worker
from ..config import settings
from ..db import get_session, session_scope
from ..deps import RateLimiter, visitor_id
from ..filters import classify, summarize_skipped
from ..indexer import STAGES
from ..models import Chunk, File, IndexJob, Message, Repository, Revision, Thread, UsageEvent
from ..search import hybrid_search

router = APIRouter()
import_limit = RateLimiter(10, 3600)
search_limit = RateLimiter(240, 3600)


# ------------------------------------------------------------------ serializers


def job_dict(j: IndexJob | None) -> dict | None:
    if j is None:
        return None
    return {
        "id": j.id,
        "kind": j.kind,
        "branch": j.branch,
        "commit_sha": j.commit_sha,
        "status": j.status,
        "stage": j.stage,
        "stage_index": j.stage_index,
        "stages": STAGES,
        "progress": j.progress,
        "counts": j.counts or {},
        "error": j.error,
        "created_at": j.created_at.isoformat() if j.created_at else None,
        "started_at": j.started_at.isoformat() if j.started_at else None,
        "finished_at": j.finished_at.isoformat() if j.finished_at else None,
    }


def revision_dict(r: Revision | None) -> dict | None:
    if r is None:
        return None
    return {
        "id": r.id,
        "branch": r.branch,
        "commit_sha": r.commit_sha,
        "commit_message": r.commit_message,
        "committed_at": r.committed_at.isoformat() if r.committed_at else None,
        "status": r.status,
        "file_count": r.file_count,
        "chunk_count": r.chunk_count,
        "line_count": r.line_count,
        "languages": r.languages or {},
        "skipped": r.skipped or [],
        "parser_version": r.parser_version,
        "embedding_model": r.embedding_model,
        "published_at": r.published_at.isoformat() if r.published_at else None,
    }


def repo_dict(s: Session, r: Repository, visitor: str | None = None) -> dict:
    latest = s.scalar(select(IndexJob).where(IndexJob.repository_id == r.id).order_by(IndexJob.id.desc()).limit(1))
    return {
        "id": r.id,
        "owner": r.owner,
        "name": r.name,
        "full_name": r.full_name,
        "description": r.description,
        "html_url": r.html_url,
        "default_branch": r.default_branch,
        "branch": r.branch,
        "visibility": r.visibility,
        "is_demo": r.full_name.lower() == settings.demo_repo.lower(),
        "owned": visitor is not None and r.created_by == visitor,
        "active_revision": revision_dict(r.active_revision),
        "latest_job": job_dict(latest),
        "created_at": r.created_at.isoformat(),
    }


def _repo(s: Session, repo_id: int) -> Repository:
    r = s.get(Repository, repo_id)
    if r is None:
        raise HTTPException(404, "Repository not found.")
    return r


def _active_rev(r: Repository) -> Revision:
    if r.active_revision is None:
        raise HTTPException(409, "This repository hasn't finished indexing yet.")
    return r.active_revision


def enqueue(s: Session, repo: Repository, branch: str, kind: str, excluded: list[str] | None = None) -> IndexJob:
    running = s.scalar(
        select(IndexJob).where(IndexJob.repository_id == repo.id, IndexJob.status.in_(["queued", "running"]),
                               IndexJob.branch == branch)
    )
    if running is not None and not excluded:
        return running
    job = IndexJob(repository_id=repo.id, branch=branch, kind=kind, excluded_paths=excluded or [])
    s.add(job)
    s.flush()
    worker.notify()
    return job


def ensure_demo() -> None:
    """Make sure the default demo repository exists and has an index (or one on the way)."""
    owner, name = settings.demo_repo.split("/")
    with session_scope() as s:
        repo = s.scalar(select(Repository).where(Repository.owner == owner, Repository.name == name))
        if repo is None:
            info = github.get_repo(owner, name)
            repo = Repository(owner=info.owner, name=info.name, description=info.description,
                              default_branch=info.default_branch, branch=settings.demo_branch or info.default_branch,
                              html_url=info.html_url)
            s.add(repo)
            s.flush()
        if repo.active_revision_id is None:
            enqueue(s, repo, repo.branch, "import")


# ------------------------------------------------------------------ import


class PreviewIn(BaseModel):
    url: str = Field(..., max_length=300)
    branch: str | None = Field(None, max_length=200)


@router.post("/repos/preview")
def preview(body: PreviewIn):
    """What an import would read: repository, branches, commit and the file filter, before anything is stored."""
    owner, name = github.parse_repo(body.url)
    info = github.get_repo(owner, name)
    branches = github.list_branches(info.owner, info.name)
    branch = body.branch or info.default_branch
    if branch not in branches and branches:
        raise HTTPException(404, f"Branch '{branch}' doesn't exist. Branches: {', '.join(branches[:10])}")
    commit = github.resolve_commit(info.owner, info.name, branch)
    tree, truncated = github.get_tree(info.owner, info.name, commit.sha)
    decisions = [classify(e.path, e.size, settings.max_file_bytes) for e in tree if e.mode != "120000"]
    sizes = {e.path: e.size for e in tree}
    included = [d for d in decisions if d.include]
    langs = Counter(d.language for d in included)
    total_bytes = sum(sizes[d.path] for d in included)
    est_tokens = total_bytes // 4
    return {
        "owner": info.owner,
        "name": info.name,
        "full_name": f"{info.owner}/{info.name}",
        "description": info.description,
        "html_url": info.html_url,
        "default_branch": info.default_branch,
        "branches": branches,
        "branch": branch,
        "commit": {"sha": commit.sha, "message": commit.message,
                   "committed_at": commit.committed_at.isoformat() if commit.committed_at else None},
        "truncated": truncated,
        "files": [{"path": d.path, "language": d.language, "size": sizes[d.path]} for d in included][: settings.max_files_per_import],
        "file_limit": settings.max_files_per_import,
        "skipped": summarize_skipped(decisions),
        "skipped_count": len(decisions) - len(included),
        "languages": dict(langs.most_common()),
        "estimate": {
            "files": min(len(included), settings.max_files_per_import),
            "bytes": total_bytes,
            "tokens": est_tokens,
            "chunks": max(1, total_bytes // 900),
            "embedding_model": settings.embedding_model,
            "embedding_cost_usd": est_tokens / 1e6 * settings.embed_rate_per_mtok,
            "seconds": max(5, int(total_bytes / 1024 / 8) + 8),
        },
        "existing_repo_id": _existing_id(info.owner, info.name),
    }


def _existing_id(owner: str, name: str) -> int | None:
    with session_scope() as s:
        return s.scalar(select(Repository.id).where(func.lower(Repository.owner) == owner.lower(),
                                                    func.lower(Repository.name) == name.lower()))


class ImportIn(BaseModel):
    url: str = Field(..., max_length=300)
    branch: str | None = Field(None, max_length=200)
    excluded_paths: list[str] = Field(default_factory=list, max_length=5000)


@router.post("/repos", status_code=202)
def import_repo(body: ImportIn, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    import_limit.check(visitor)
    owner, name = github.parse_repo(body.url)
    info = github.get_repo(owner, name)
    repo = s.scalar(select(Repository).where(func.lower(Repository.owner) == info.owner.lower(),
                                             func.lower(Repository.name) == info.name.lower()))
    branch = body.branch or info.default_branch
    if repo is None:
        repo = Repository(owner=info.owner, name=info.name, description=info.description,
                          default_branch=info.default_branch, branch=branch, html_url=info.html_url,
                          created_by=visitor)
        s.add(repo)
        s.flush()
    elif repo.created_by is None and repo.full_name.lower() != settings.demo_repo.lower():
        repo.created_by = visitor
    job = enqueue(s, repo, branch, "import", body.excluded_paths)
    s.flush()
    return {"repo": repo_dict(s, repo, visitor), "job": job_dict(job)}


# ------------------------------------------------------------------ repositories


@router.get("/repos")
def list_repos(visitor: str = Depends(visitor_id), q: str | None = None, s: Session = Depends(get_session, scope="function")):
    """The demo repository plus repositories this visitor imported or has conversations about."""
    talked = select(Thread.repository_id).where(Thread.visitor_id == visitor)
    stmt = select(Repository).where(
        (Repository.created_by == visitor)
        | (func.lower(Repository.owner + "/" + Repository.name) == settings.demo_repo.lower())
        | Repository.id.in_(talked)
    ).order_by(Repository.updated_at.desc())
    rows = s.scalars(stmt).all()
    if q:
        rows = [r for r in rows if q.lower() in r.full_name.lower()]
    return [repo_dict(s, r, visitor) for r in rows]


@router.get("/repos/lookup/{owner}/{name}")
def lookup(owner: str, name: str, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    r = s.scalar(select(Repository).where(func.lower(Repository.owner) == owner.lower(),
                                          func.lower(Repository.name) == name.lower()))
    if r is None:
        raise HTTPException(404, "Not imported yet.")
    return repo_dict(s, r, visitor)


@router.get("/repos/{repo_id}")
def get_repo(repo_id: int, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    return repo_dict(s, _repo(s, repo_id), visitor)


@router.delete("/repos/{repo_id}", status_code=204)
def delete_repo(repo_id: int, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    r = _repo(s, repo_id)
    if r.created_by != visitor:
        raise HTTPException(403, "Only the visitor who imported this repository can delete it." if r.created_by
                            else "The demo repository can't be deleted.")
    r.active_revision_id = None
    s.flush()
    s.delete(r)


class SyncIn(BaseModel):
    branch: str | None = Field(None, max_length=200)


@router.post("/repos/{repo_id}/sync", status_code=202)
def sync(repo_id: int, body: SyncIn | None = None, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    import_limit.check(visitor)
    r = _repo(s, repo_id)
    branch = (body.branch if body else None) or r.branch
    if body and body.branch and body.branch != r.branch:
        if body.branch not in github.list_branches(r.owner, r.name):
            raise HTTPException(404, f"Branch '{body.branch}' doesn't exist.")
    job = enqueue(s, r, branch, "sync")
    return job_dict(job)


@router.get("/repos/{repo_id}/branches")
def branches(repo_id: int, s: Session = Depends(get_session, scope="function")):
    r = _repo(s, repo_id)
    return {"branches": github.list_branches(r.owner, r.name), "current": r.branch, "default": r.default_branch}


@router.get("/repos/{repo_id}/jobs")
def jobs(repo_id: int, s: Session = Depends(get_session, scope="function")):
    rows = s.scalars(select(IndexJob).where(IndexJob.repository_id == repo_id).order_by(IndexJob.id.desc()).limit(25))
    return [job_dict(j) for j in rows]


@router.get("/jobs/{job_id}")
def get_job(job_id: int, s: Session = Depends(get_session, scope="function")):
    j = s.get(IndexJob, job_id)
    if j is None:
        raise HTTPException(404, "Job not found.")
    return job_dict(j)


@router.post("/jobs/{job_id}/cancel")
def cancel_job(job_id: int, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    j = s.get(IndexJob, job_id)
    if j is None:
        raise HTTPException(404, "Job not found.")
    r = s.get(Repository, j.repository_id)
    if r is None or r.created_by != visitor:  # repositories are shared; only the importer may stop indexing
        raise HTTPException(403, "Only the visitor who imported this repository can cancel its indexing.")
    if j.status in ("queued", "running"):
        j.status = "canceled"
    return job_dict(j)


@router.get("/jobs/{job_id}/events")
async def job_events(job_id: int):
    """Server-sent progress: one event per change, ending when the job finishes."""

    async def gen():
        last = None
        while True:
            with session_scope() as s:
                data = job_dict(s.get(IndexJob, job_id))
            if data is None:
                yield {"event": "error", "data": json.dumps({"message": "Job not found."})}
                return
            snap = json.dumps(data, sort_keys=True)
            if snap != last:
                last = snap
                yield {"event": "job", "data": snap}
            if data["status"] in ("done", "failed", "canceled"):
                return
            await asyncio.sleep(0.5)

    return EventSourceResponse(gen())


# ------------------------------------------------------------------ index content


@router.get("/repos/{repo_id}/tree")
def tree(repo_id: int, s: Session = Depends(get_session, scope="function")):
    r = _repo(s, repo_id)
    rev = _active_rev(r)
    files = s.execute(
        select(File.path, File.language, File.line_count, File.size, File.parse_status)
        .where(File.revision_id == rev.id).order_by(File.path)
    ).all()
    return {
        "revision": revision_dict(rev),
        "files": [{"path": p, "language": l, "lines": n, "size": z, "parse_status": ps} for p, l, n, z, ps in files],
        "skipped": rev.skipped or [],
    }


@router.get("/repos/{repo_id}/file")
def file(repo_id: int, path: str = Query(..., max_length=1000), s: Session = Depends(get_session, scope="function")):
    r = _repo(s, repo_id)
    rev = _active_rev(r)
    f = s.scalar(select(File).where(File.revision_id == rev.id, File.path == path))
    if f is None:
        raise HTTPException(404, f"{path} isn't in the indexed revision.")
    return {
        "path": f.path,
        "language": f.language,
        "lines": f.line_count,
        "size": f.size,
        "content": f.content,
        "symbols": f.symbols or [],
        "imports": f.imports or [],
        "commit_sha": rev.commit_sha,
        "url": github.blob_url(r.owner, r.name, rev.commit_sha, f.path),
    }


@router.get("/repos/{repo_id}/search")
def search(
    repo_id: int,
    q: str = Query(..., min_length=1, max_length=500),
    methods: str = "exact,lexical,semantic",
    path: str | None = None,
    language: str | None = None,
    limit: int = Query(12, ge=1, le=50),
    visitor: str = Depends(visitor_id),
    s: Session = Depends(get_session, scope="function"),
):
    search_limit.check(visitor)
    r = _repo(s, repo_id)
    rev = _active_rev(r)
    ms = tuple(m for m in methods.split(",") if m in ("exact", "lexical", "semantic")) or ("exact", "lexical", "semantic")
    hits = hybrid_search(s, rev.id, q, limit=limit, methods=ms, path_prefix=path, language=language)
    out = []
    for h in hits:
        d = h.to_dict()
        d["url"] = github.blob_url(r.owner, r.name, rev.commit_sha, h.path, h.start_line, h.end_line)
        d["preview"] = h.content[:300]
        out.append(d)
    return {"query": q, "methods": ms, "revision_id": rev.id, "results": out}


_EXTS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", "/index.ts", "/index.tsx", "/index.js"]


@router.get("/repos/{repo_id}/graph")
def graph(repo_id: int, s: Session = Depends(get_session, scope="function")):
    """File-level dependency graph from import statements (relative and `@/` aliases resolved)."""
    r = _repo(s, repo_id)
    rev = _active_rev(r)
    rows = s.execute(select(File.path, File.imports, File.language, File.line_count).where(File.revision_id == rev.id)).all()
    paths = {p for p, *_ in rows}
    nodes, edges, external = [], [], Counter()
    for path, imports, lang, lines in rows:
        if lang not in ("typescript", "tsx", "javascript"):
            continue
        nodes.append({"id": path, "language": lang, "lines": lines})
        for spec in imports or []:
            target = None
            if spec.startswith("."):
                base = posixpath.normpath(posixpath.join(posixpath.dirname(path), spec))
            elif spec.startswith("@/"):
                base = "src/" + spec[2:]
            elif spec.startswith("~/"):
                base = spec[2:]
            else:
                pkg = "/".join(spec.split("/")[:2]) if spec.startswith("@") else spec.split("/")[0]
                external[pkg] += 1
                continue
            for ext in _EXTS:
                if base + ext in paths:
                    target = base + ext
                    break
            if target:
                edges.append({"source": path, "target": target})
    indeg = Counter(e["target"] for e in edges)
    for n in nodes:
        n["imported_by"] = indeg.get(n["id"], 0)
    return {"nodes": nodes, "edges": edges, "external": dict(external.most_common(30))}


@router.get("/repos/{repo_id}/stats")
def stats(repo_id: int, visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    r = _repo(s, repo_id)
    usage = s.execute(
        select(UsageEvent.kind, UsageEvent.provider, func.sum(UsageEvent.input_tokens), func.sum(UsageEvent.output_tokens),
               func.sum(UsageEvent.cost_usd), func.count())
        .where(UsageEvent.repository_id == r.id).group_by(UsageEvent.kind, UsageEvent.provider)
    ).all()
    recent = s.execute(
        select(Thread.id, Thread.title, Thread.updated_at)
        .where(Thread.repository_id == r.id, Thread.visitor_id == visitor)
        .order_by(Thread.updated_at.desc()).limit(5)
    ).all()
    return {
        "usage": [{"kind": k, "provider": p, "input_tokens": int(i or 0), "output_tokens": int(o or 0),
                   "cost_usd": float(c or 0), "events": n} for k, p, i, o, c, n in usage],
        "recent_threads": [{"id": i, "title": t, "updated_at": u.isoformat()} for i, t, u in recent],
        "chunks_by_kind": dict(s.execute(
            select(Chunk.kind, func.count()).where(Chunk.revision_id == r.active_revision_id).group_by(Chunk.kind)
        ).all()) if r.active_revision_id else {},
    }


@router.get("/usage")
def usage(visitor: str = Depends(visitor_id), s: Session = Depends(get_session, scope="function")):
    """Totals for this visitor's conversations plus indexing across their repositories."""
    msgs = s.execute(
        select(func.count(), func.sum(Message.input_tokens), func.sum(Message.output_tokens), func.sum(Message.cost_usd),
               func.avg(Message.duration_ms))
        .join(Thread, Thread.id == Message.thread_id)
        .where(Thread.visitor_id == visitor, Message.role == "assistant")
    ).one()
    by_provider = s.execute(
        select(Message.provider, func.count())
        .join(Thread, Thread.id == Message.thread_id)
        .where(Thread.visitor_id == visitor, Message.role == "assistant").group_by(Message.provider)
    ).all()
    return {
        "answers": int(msgs[0] or 0),
        "input_tokens": int(msgs[1] or 0),
        "output_tokens": int(msgs[2] or 0),
        "cost_usd": float(msgs[3] or 0),
        "avg_duration_ms": int(msgs[4] or 0),
        "by_provider": {p or "unknown": n for p, n in by_provider},
    }
