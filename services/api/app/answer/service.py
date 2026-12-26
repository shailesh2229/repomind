"""Answer pipeline: retrieve → generate (streamed) → validate citations → persist.

Each assistant message is produced by a background run whose events are kept
in memory with sequence numbers, so an SSE client can disconnect and resume
with `?after=<seq>` and a stop request can end generation mid-stream.
"""

from __future__ import annotations

import hashlib
import logging
import re
import threading
import time
from dataclasses import dataclass, field

from sqlalchemy import select

from .. import github
from ..config import settings
from ..db import hold, if_free, session_scope
from ..models import Citation, File, Message, Repository, Revision, Thread, UsageEvent
from sqlalchemy import text

from .. import search
from ..search import Hit, code_tokens, hybrid_search
from . import citations as cit
from .prompts import build_messages
from .providers import _ASSIGN, PROVIDERS, ExtractiveProvider, ProviderError, pick

log = logging.getLogger("repomind.answer")

INSUFFICIENT = "I couldn't find this in the indexed code."
_FOLLOWUP_HINT = re.compile(r"\b(it|its|that|this|they|them|those|these|there|he|she|which one|the same)\b", re.I)


# ------------------------------------------------------------------ run registry


@dataclass
class Run:
    message_id: str
    events: list[tuple[int, str, dict]] = field(default_factory=list)
    done: bool = False
    cancel: bool = False
    finished_at: float = 0.0
    cond: threading.Condition = field(default_factory=threading.Condition)

    def emit(self, event: str, data: dict) -> None:
        with self.cond:
            self.events.append((len(self.events) + 1, event, data))
            if event in ("done", "error"):
                self.done = True
                self.finished_at = time.time()
            self.cond.notify_all()

    def wait_after(self, seq: int, timeout: float = 15.0) -> list[tuple[int, str, dict]]:
        with self.cond:
            if len(self.events) <= seq and not self.done:
                self.cond.wait(timeout)
            return self.events[seq:]


_runs: dict[str, Run] = {}
_runs_lock = threading.Lock()


def get_run(message_id: str) -> Run | None:
    with _runs_lock:
        # drop finished runs after 10 minutes; the message itself is in the database
        for k in [k for k, r in _runs.items() if r.done and time.time() - r.finished_at > 600]:
            _runs.pop(k, None)
        return _runs.get(message_id)


def cancel(message_id: str) -> bool:
    run = get_run(message_id)
    if run is None or run.done:
        return False
    run.cancel = True
    return True


def start(message_id: str, provider: str | None, fresh: bool = False) -> Run:
    """Answer in a background thread. fresh=True (regenerate) skips the answer cache."""
    run = Run(message_id)
    release = hold(_key(message_id))  # before the caller hears about the message, so no copy takes it for abandoned
    with _runs_lock:
        _runs[message_id] = run

    def work() -> None:
        try:
            _safe_answer(run, provider, fresh)
        finally:
            release()

    threading.Thread(target=work, name=f"answer-{message_id[:8]}", daemon=True).start()
    return run


def _key(message_id: str) -> str:
    return f"answer:{message_id}"


def poll(message_id: str) -> dict | None:
    """An answer another copy of the API is writing: None while it works, then the finished message."""
    for attempt in range(2):
        with session_scope() as s:
            m = s.get(Message, message_id)
            if m is None:
                return {"id": message_id, "status": "failed", "error": "This answer was replaced."}
            if m.status != "streaming":
                return serialize_message(m)
            if attempt:  # nobody holds it and it still isn't finished
                m.status, m.error = "failed", "Interrupted by a server restart."
                return serialize_message(m)
        with if_free(_key(message_id)) as free:
            if not free:
                return None
    return None


# ------------------------------------------------------------------ serialization


def serialize_citation(c: Citation) -> dict:
    return {
        "evidence_id": c.evidence_id,
        "chunk_id": c.chunk_id,
        "path": c.path,
        "start_line": c.start_line,
        "end_line": c.end_line,
        "url": c.url,
        "link_valid": c.link_valid,
        "support": c.support,
        "supported": c.support >= cit.SUPPORTED,
        "claim": c.claim,
        "auto": bool(c.auto),
    }


def serialize_message(m: Message) -> dict:
    return {
        "id": m.id,
        "thread_id": m.thread_id,
        "role": m.role,
        "content": m.content,
        "status": m.status,
        "answer_status": m.answer_status,
        "provider": m.provider,
        "model": m.model,
        "error": m.error,
        "retrieval": m.retrieval,
        "validation": m.validation,
        "followups": m.followups or [],
        "duration_ms": m.duration_ms,
        "input_tokens": m.input_tokens,
        "output_tokens": m.output_tokens,
        "cost_usd": m.cost_usd,
        "feedback": m.feedback,
        "created_at": m.created_at.isoformat() if m.created_at else None,
        "citations": [serialize_citation(c) for c in m.citations] if m.role == "assistant" else [],
    }


# ------------------------------------------------------------------ pipeline


def _safe_answer(run: Run, provider: str | None, fresh: bool = False) -> None:
    try:
        _answer(run, provider, fresh)
    except Exception as e:
        log.exception("answer run crashed")
        with session_scope() as s:
            m = s.get(Message, run.message_id)
            if m is not None:
                m.status, m.error = "failed", f"{type(e).__name__}: {e}"
        run.emit("error", {"message": "Something went wrong while answering. Try again.", "detail": str(e)[:300]})


def _retrieval_query(question: str, history: list[dict]) -> str:
    """For follow-ups ("what threshold does it use?") add the previous question as context."""
    prev = next((t["content"] for t in reversed(history) if t["role"] == "user"), None)
    if not prev:
        return question
    words = len(question.split())
    lower = question.lower()
    follow = (
        words <= 4
        or lower.startswith(("and ", "what about", "how about", "also ", "then "))
        or (_FOLLOWUP_HINT.search(question) and not code_tokens(question) and words <= 12)
    )
    return f"{prev}\n{question}" if follow else question


def _retrieve(s, rev_id: int, question: str, query: str, limit: int) -> list[Hit]:
    """Hybrid search; a follow-up fuses results for the bare question (weight 1) and with context (0.8)."""
    if query == question:
        hits = hybrid_search(s, rev_id, question, limit=limit)
    else:
        a = hybrid_search(s, rev_id, question, limit=limit * 2)
        b = hybrid_search(s, rev_id, query, limit=limit * 2)
        merged: dict[int, Hit] = {}
        for weight, group in ((1.0, a), (0.8, b)):
            for h in group:
                if h.chunk_id in merged:
                    merged[h.chunk_id].score += weight * h.score
                    for k, v in h.ranks.items():
                        merged[h.chunk_id].ranks.setdefault(k, v)
                else:
                    h.score *= weight
                    merged[h.chunk_id] = h
        hits = sorted(merged.values(), key=lambda h: -h.score)[:limit]
    return hits + _definitions_for(s, rev_id, hits, limit=2)


_CONST = re.compile(r"\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b|\b[A-Z]{3,}\b")


def _definitions_for(s, rev_id: int, hits: list[Hit], limit: int) -> list[Hit]:
    """Context expansion: short constant definitions used by the top passages (e.g. a threshold)."""
    have = {h.chunk_id for h in hits}
    names: list[str] = []
    for h in hits[:3]:
        for n in _CONST.findall(h.content):
            if n not in names and n != (h.symbol or ""):
                names.append(n)
    if not names:
        return []
    rows = s.execute(
        text(
            """SELECT c.id, c.path, c.language, c.symbol, c.kind, c.start_line, c.end_line, c.content
            FROM chunks c WHERE c.revision_id = :rev AND c.symbol = ANY(:names) AND c.kind = 'const'
              AND c.end_line - c.start_line <= 4 ORDER BY array_position(:names, c.symbol::text) LIMIT :lim"""
        ),
        {"rev": rev_id, "names": names[:20], "lim": limit + len(have)},
    ).all()
    extra = []
    for r in rows:
        if r[0] in have:
            continue
        h = Hit(*r)
        h.ranks = {"expansion": 1}
        h.raw = {"expansion": 1.0}
        extra.append(h)
        if len(extra) == limit:
            break
    return extra


# ------------------------------------------------------------------ fast paths

CACHE_VERSION = "v2"  # bump when retrieval, prompts or validation change in a way that changes answers
_VALUE_Q = re.compile(r"\b(value|values|assigned|set to|equals?|defined as|what is|what's|whats|what are)\b", re.I)
_NOT_A_VALUE = re.compile(r"=>|^\s*(?:function|async|await|new)\b|^\s*\{|\w\(")


def _norm_question(q: str) -> str:
    return re.sub(r"\s+", " ", q.strip().lower()).rstrip("?.! ")


def cache_key(rev_id: int, provider: str, question: str) -> str:
    return hashlib.sha256(f"{CACHE_VERSION}|{rev_id}|{provider}|{_norm_question(question)}".encode()).hexdigest()


def direct_answer(question: str, hits: list[Hit]) -> str | None:
    """Answer "what is the value of X?" from the parsed definition, without a model.

    Only for a declared constant or variable whose value is a short literal or expression
    (`= 14`, `= 0.2`, `= 2 * 1024 * 1024`, `= ["image/png"]`), never a function or a call.
    """
    if not _VALUE_Q.search(question):
        return named_value_answer(question, hits)
    for tok in code_tokens(question):
        decl = re.compile(rf"(?:\b(?:const|let|var|readonly|static)\s+|^\s*(?:export\s+)?){re.escape(tok)}\b", re.M)
        for i, h in enumerate(hits, start=1):
            m = re.search(_ASSIGN.format(name=re.escape(tok)), h.content)
            if not m:
                continue
            line_start = h.content.rfind("\n", 0, m.start()) + 1
            line_text = h.content[line_start : h.content.find("\n", m.start()) if "\n" in h.content[m.start():] else None]
            value = m.group(1).strip().rstrip(",").strip()
            if not decl.search(line_text) or len(value) > 60 or _NOT_A_VALUE.search(value):
                continue
            comment = ""
            rest = h.content[m.end(): (h.content.find("\n", m.end()) + 1 or len(h.content) + 1) - 1]
            note = re.match(r"\s*;?\s*//\s*(.+)", rest)
            if note and len(note.group(1).strip()) <= 40:
                comment = f" ({note.group(1).strip()})"
            line = h.start_line + h.content[:m.start()].count("\n")
            return f"`{tok}` is `{value}`{comment} [E{i}]. It is defined in `{h.path}` on line {line} [E{i}]."
    return named_value_answer(question, hits)


# --- plain-language lookups ("How long does a session last?" -> MAX_AGE in session.ts)

_LOOKUP_Q = re.compile(r"^\s*(what|which|how many|how much|how long|how often|how big|how large)\b", re.I)
_NOT_LOOKUP = re.compile(r"\b(what (does|do|did|happens|would|should)|why|purpose|difference|how (does|do|is|are) .* work)\b", re.I)
_CONST_DECL = re.compile(r"^[ \t]*(?:export[ \t]+)?(?:const|let|var)[ \t]+([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*)\b[ \t]*(?::[^=\n]+)?=(?![=>])[ \t]*([^;\n]+)", re.M)
_LITERAL = re.compile(r"""^(?:[\d_.]+(?:\s*[*/+-]\s*[\d_.]+)*|"[^"]*"|'[^']*'|`[^`$]*`|\[(?:\s*(?:"[^"]*"|'[^']*'|[\d_.]+)\s*,?)+\]|true|false|[A-Z][A-Z0-9_]+)$""")
_UNIT_PARTS = {"ms", "s", "sec", "secs", "seconds", "bytes", "kb", "mb", "px", "count", "num"}
_MODIFIERS = {"max", "min", "default", "total"}
# words in a question that stand for a part of a constant's name
_NAME_HINTS = {
    "threshold": ["need", "minimum", "least", "cutoff", "enough", "required"],
    "types": ["type", "format", "kind", "accept", "allow", "extension"],
    "age": ["long", "last", "expir", "duration", "valid"],
    "ttl": ["long", "last", "expir"],
    "poll": ["often", "check", "refresh", "interval"],
    "bytes": ["size", "big", "large"],
    "max": ["maximum", "most", "largest", "biggest", "upper"],
    "min": ["minimum", "least", "smallest", "lower"],
    "limit": ["many", "most", "maximum"],
    "len": ["length", "long", "characters"],
    "length": ["long", "characters"],
}


def _safe_number(expr: str) -> float | None:
    if not re.fullmatch(r"[\d_.\s*/+-]+", expr):
        return None
    try:
        return float(eval(expr.replace("_", ""), {"__builtins__": {}}, {}))  # digits and operators only
    except Exception:
        return None


def _humanize(name: str, value: str) -> str:
    n = _safe_number(value)
    if n is None:
        return ""
    parts = name.lower().split("_")
    if "bytes" in parts:
        for unit, size in (("GB", 1024**3), ("MB", 1024**2), ("KB", 1024)):
            if n >= size:
                return f" ({n / size:g} {unit})"
    if "ms" in parts and n >= 1000:
        return f" ({n / 1000:g} seconds)"
    if re.match(r"\s*60\s*\*\s*60\b", value) or parts[-1] in ("s", "secs", "seconds"):
        for unit, size in (("days", 86400), ("hours", 3600), ("minutes", 60)):
            if n >= size and n % size == 0:
                return f" ({int(n):,} seconds = {int(n // size)} {unit})"
    if any(op in value for op in "*/+-"):
        return f" (= {n:,g})"
    return ""


def named_value_answer(question: str, hits: list[Hit]) -> str | None:
    """Match a plain-language value question to one UPPER_CASE constant in the top passages.

    Every meaningful part of the constant's name must be covered by the question (directly,
    by stem, or through _NAME_HINTS). A one-part name also needs a second covered part (a
    modifier or unit such as MAX or BYTES) or a question word in its file path. Two different
    candidates with the same score mean no fast answer.
    """
    if not _LOOKUP_Q.search(question) or _NOT_LOOKUP.search(question):
        return None
    terms = {t for t, _ in search.lexical_terms(question, expand=True)}
    words = {search._stem(w) for w in re.findall(r"[a-z]+", question.lower()) if len(w) > 2} - search.GENERIC

    def covered(part: str) -> bool:
        p = search._stem(part)
        if any(t == p or t.startswith(p) or (len(t) > 3 and p.startswith(t)) for t in terms):
            return True
        return any(any(t.startswith(h) for t in terms) for h in _NAME_HINTS.get(part, []))

    cands = []
    # top fused passages plus the constant definitions retrieval expanded them with
    pool = [(i, h) for i, h in enumerate(hits, start=1) if i <= 6 or "expansion" in h.ranks]
    for i, h in pool:
        for m in _CONST_DECL.finditer(h.content):
            name, value = m.group(1), m.group(2).strip().rstrip(",").strip()
            if len(value) > 60 or not _LITERAL.match(value):
                continue
            parts = name.lower().split("_")
            required = [p for p in parts if p not in _UNIT_PARTS and p not in _MODIFIERS]
            if not required or not all(covered(p) for p in required):
                continue
            if ("max" in parts and re.search(r"\bmin(imum)?\b", question, re.I)) or ("min" in parts and re.search(r"\bmax(imum)?\b", question, re.I)):
                continue
            n_covered = sum(covered(p) for p in parts)
            # one meaningful part alone is weak evidence: also want a modifier/unit match or the file's name
            if len(required) == 1 and n_covered < 2 and not any(w in h.path.lower() for w in words if len(w) > 3):
                continue
            score = (len(required), n_covered)
            line = h.start_line + h.content[: m.start()].count("\n") + (1 if h.content[m.start()] == "\n" else 0)
            cands.append((score, -i, name, value, h, i, line))
    if not cands:
        return None
    cands.sort(key=lambda c: (c[0], c[1]), reverse=True)
    best = cands[0]
    if any(c[0] == best[0] and c[3] != best[3] and c[2] != best[2] for c in cands[1:]):
        return None  # two constants fit equally well: let a model or the passages decide
    _, _, name, value, h, i, line = best
    alias = ""
    if re.fullmatch(r"[A-Z][A-Z0-9_]+", value):  # SESSION_COOKIE = COOKIE: follow one step
        for j, h2 in enumerate(hits, start=1):
            m2 = re.search(_ASSIGN.format(name=re.escape(value)), h2.content)
            if m2 and _LITERAL.match(m2.group(1).strip()) and not re.fullmatch(r"[A-Z][A-Z0-9_]+", m2.group(1).strip()):
                alias = f", which is `{m2.group(1).strip()}` [E{j}]"
                break
        if not alias:
            return None
    return (f"`{name}` is `{value}`{_humanize(name, value)}{alias} [E{i}]. "
            f"It is defined in `{h.path}` on line {line} [E{i}].")


def _cached_answer(rev_id: int, key: str, exclude_id: str):
    with session_scope() as s:
        src = s.scalars(
            select(Message)
            .where(Message.cache_key == key, Message.status == "complete", Message.answer_status == "answered",
                   Message.id != exclude_id)
            .order_by(Message.created_at.desc())
            .limit(1)
        ).first()
        if src is None:
            return None
        return {
            "id": src.id, "content": src.content, "provider": src.provider, "model": src.model,
            "retrieval": src.retrieval, "validation": src.validation, "followups": src.followups or [],
            "citations": [
                {k: getattr(c, k) for k in ("chunk_id", "evidence_id", "path", "start_line", "end_line", "url",
                                             "link_valid", "support", "claim", "auto")}
                for c in src.citations
            ],
        }


def _finish_cached(run: Run, cached: dict, t0: float) -> None:
    run.emit("status", {"stage": "generating", "label": "Reusing an earlier answer to this question",
                        "provider": cached["provider"], "model": cached["model"]})
    if cached["retrieval"]:
        run.emit("retrieval", cached["retrieval"])
    run.emit("token", {"text": cached["content"]})
    validation = dict(cached["validation"] or {})
    validation.update(path="cache", cached_from=cached["id"],
                      timings={"retrieval_ms": 0, "first_token_ms": int((time.time() - t0) * 1000), "generation_ms": 0})
    with session_scope() as s:
        m = s.get(Message, run.message_id)
        m.content = cached["content"]
        m.status = "complete"
        m.answer_status = "answered"
        m.provider, m.model = cached["provider"], cached["model"]
        m.retrieval, m.validation, m.followups = cached["retrieval"], validation, cached["followups"]
        m.input_tokens = m.output_tokens = 0
        m.cost_usd = 0.0
        for c in cached["citations"]:
            s.add(Citation(message_id=m.id, **c))
        m.duration_ms = int((time.time() - t0) * 1000)
        s.flush()
        s.refresh(m)
        payload = serialize_message(m)
    run.emit("done", payload)


def _followups(question: str, hits: list[Hit]) -> list[str]:
    out: list[str] = []
    seen = set()
    for h in hits[:6]:
        sym = (h.symbol or "").split(",")[0].strip()
        if not sym or sym in seen or sym in question or h.kind in ("imports", "section", "test", "block"):
            continue
        seen.add(sym)
        if h.kind in ("function", "method"):
            out.append(f"Where is `{sym}` called?")
        elif h.kind == "const":
            out.append(f"Where is `{sym}` used?")
        else:
            out.append(f"Explain `{sym}` in `{h.path.split('/')[-1]}`")
        if len(out) == 2:
            break
    test_target = next((h for h in hits[:4] if h.kind in ("function", "method") and h.symbol and "test" not in h.path), None)
    if test_target:
        out.append(f"Which tests cover `{test_target.symbol}`?")
    return out[:3]


def _answer(run: Run, requested: str | None, fresh: bool = False) -> None:
    t0 = time.time()
    run.emit("status", {"stage": "retrieving", "label": "Searching the index"})
    provider_key = pick(requested)

    with session_scope() as s:
        msg = s.get(Message, run.message_id)
        thread = s.get(Thread, msg.thread_id)
        rev = s.get(Revision, thread.revision_id)
        repo = s.get(Repository, thread.repository_id)
        owner, name, commit, rev_id = repo.owner, repo.name, rev.commit_sha, rev.id
        all_msgs = s.scalars(select(Message).where(Message.thread_id == thread.id).order_by(Message.created_at)).all()
        idx = next(i for i, m in enumerate(all_msgs) if m.id == msg.id)
        question_msg = all_msgs[idx - 1]
        question = question_msg.content
        history: list[dict] = []
        for m in all_msgs[: idx - 1]:
            if m.role == "assistant" and m.status != "complete":
                if history and history[-1]["role"] == "user":
                    history.pop()
                continue
            history.append({"role": m.role, "content": m.content})
        if history and history[-1]["role"] == "user":
            history.pop()

    # 1. Same question, same revision, same model: reuse the stored answer (first turn only).
    ckey = cache_key(rev_id, provider_key, question) if not history else None
    if ckey and settings.answer_cache and not fresh:
        cached = _cached_answer(rev_id, ckey, run.message_id)
        if cached:
            _finish_cached(run, cached, t0)
            return

    with session_scope() as s:
        query = _retrieval_query(question, history)
        hits = _retrieve(s, rev_id, question, query, settings.context_passages)
        missing_all = search.unmatched_terms(s, rev_id, question)
        missing = search.decisive_missing(question, missing_all)
        files = {f.path: f.line_count for f in s.execute(select(File.path, File.line_count).where(File.revision_id == rev_id))}

    evidence = []
    for i, h in enumerate(hits, start=1):
        d = h.to_dict()
        d.update(evidence_id=f"E{i}", url=github.blob_url(owner, name, commit, h.path, h.start_line, h.end_line),
                 preview=h.content[:400])
        evidence.append(d)
    retrieval = {
        "query": query,
        "rewritten": query != question,
        "methods": ["exact", "lexical", "semantic", "expansion"],
        "fusion": "rrf",
        "k": 60,
        "candidates_per_list": settings.candidates_per_list,
        "evidence": evidence,
        "unmatched_terms": missing_all,
        "decisive_missing": missing,
        "ms": int((time.time() - t0) * 1000),
    }
    run.emit("retrieval", retrieval)
    t_retrieved = time.time()
    first_token_at: list[float] = []

    strong = bool(hits) and (
        any("exact" in h.ranks for h in hits[:3])
        or max((h.raw.get("semantic", 0) for h in hits), default=0) >= 0.5
        or sum(1 for h in hits[:3] if "lexical" in h.ranks) >= 2
    )

    tokens: list[str] = []

    def on_text(delta: str) -> None:
        if not first_token_at:
            first_token_at.append(time.time())
        tokens.append(delta)
        run.emit("token", {"text": delta})

    gen = None
    used = provider_key
    error_note = None
    direct = None
    absent = False
    if hits and query == question and (requested in (None, "auto", "extractive")):
        direct = direct_answer(question, hits)
        # A named technology the repository never mentions: say so now instead of waiting on a model.
        absent = not direct and bool(missing)
    if not hits:
        on_text(INSUFFICIENT + " The index returned no passages for this question.")
        used = "extractive"
    elif direct:
        # 2. A constant's value is already in the parsed code: no model needed.
        run.emit("status", {"stage": "generating", "label": "Reading the definition", "provider": "direct", "model": "parsed-code"})
        on_text(direct)
        used = "direct"
    elif absent:
        run.emit("status", {"stage": "generating", "label": "Checking the index", "provider": "extractive", "model": "extractive-v1"})
        gen = ExtractiveProvider().generate_from_hits(question, hits, on_text, missing)
        used = "extractive"
    else:
        order = [provider_key] + [k for k in ("local", "extractive") if k != provider_key]
        for key in order:
            if key != provider_key and gen is None and tokens:
                break
            used = key
            run.emit("status", {"stage": "generating", "label": f"Writing answer with {PROVIDERS[key].label}",
                                "provider": key, "model": PROVIDERS[key].model})
            try:
                if key == "extractive":
                    reason = None
                    if key != provider_key:
                        reason = (f"{PROVIDERS[provider_key].label} was too slow to start" if error_note and "started answering" in error_note
                                  else f"{PROVIDERS[provider_key].label} couldn't answer")
                    gen = ExtractiveProvider().generate_from_hits(question, hits, on_text, missing, reason)
                else:
                    idx = list(range(len(hits)))
                    max_chars = 1600
                    if key == "local":  # 3. smaller prompt for the small model; E-numbers stay the same
                        fused = [i for i, h in enumerate(hits) if "expansion" not in h.ranks][: settings.local_context_passages]
                        idx = fused + [i for i, h in enumerate(hits) if "expansion" in h.ranks]
                        max_chars = settings.local_passage_chars
                    msgs = build_messages(question, [hits[i] for i in idx], history, f"{owner}/{name}@{commit[:7]}", missing,
                                          ids=[i + 1 for i in idx], max_chars=max_chars)
                    gen = PROVIDERS[key].generate(msgs, on_text, lambda: run.cancel)
                break
            except ProviderError as e:
                log.warning("provider %s failed: %s", key, e)
                error_note = str(e)
                if tokens:  # partial output already streamed; don't mix two providers in one answer
                    break
                run.emit("status", {"stage": "fallback", "label": f"{PROVIDERS[key].label} unavailable: {e}"})

    raw_text = "".join(tokens).strip()
    canceled = run.cancel or (gen is not None and gen.stopped)

    run.emit("status", {"stage": "validating", "label": "Checking citations"})
    clean, accepted, rejected = cit.check(raw_text, hits, question)
    insufficient = clean.startswith("I couldn't find") or not hits
    auto = []
    if not accepted and not insufficient and hits:
        clean, auto = cit.auto_cite(clean, hits, question)
        accepted = auto
    if not insufficient and not strong and not accepted:
        insufficient = True

    rows: list[dict] = []
    for c in accepted:
        h = c.hit
        valid = h.path in files and 1 <= h.start_line <= h.end_line <= files[h.path]
        rows.append({
            "evidence_id": c.evidence_id, "chunk_id": h.chunk_id, "path": h.path,
            "start_line": h.start_line, "end_line": h.end_line,
            "url": github.blob_url(owner, name, commit, h.path, h.start_line, h.end_line),
            "link_valid": valid, "support": c.support, "claim": cit.CITE_ANY.sub("", c.claim).strip()[:600],
            "auto": c.auto,
        })
    supported = sum(1 for r in rows if r["support"] >= cit.SUPPORTED)
    if not insufficient and rows and supported == 0:
        answer_status = "unverified"  # cites real passages, but they don't contain what the answer claims
    else:
        answer_status = "insufficient" if insufficient else "answered"
    validation = {
        "accepted": len(rows),
        "rejected": rejected,
        "supported": supported,
        "unsupported": len(rows) - supported,
        "links_valid": sum(1 for r in rows if r["link_valid"]),
        "auto_cited": len(auto),
        "support_threshold": cit.SUPPORTED,
        "method": "Lexical overlap between each claim and the passage it cites (identifiers, numbers, content words). A high score means the words are there, not that the reasoning is right.",
        "strong_retrieval": strong,
        "path": "direct" if used == "direct" else ("absent" if absent else ("model" if used in ("anthropic", "local") else "extractive")),
        "timings": {
            "retrieval_ms": int((t_retrieved - t0) * 1000),
            "first_token_ms": int((first_token_at[0] - t0) * 1000) if first_token_at else None,
            "generation_ms": int((time.time() - t_retrieved) * 1000),
        },
    }
    followups = [] if insufficient or canceled else _followups(question, hits)
    duration = int((time.time() - t0) * 1000)

    with session_scope() as s:
        m = s.get(Message, run.message_id)
        m.content = clean
        m.status = "canceled" if canceled else ("complete" if (gen is not None or not hits or used == "direct") else "failed")
        m.error = error_note if m.status == "failed" else None
        m.answer_status = answer_status
        m.provider = used
        m.model = "parsed-code" if used == "direct" else ((gen.model if gen else PROVIDERS[used].model) if used in PROVIDERS else used)
        if ckey and m.status == "complete" and answer_status == "answered" and used == provider_key and used in ("anthropic", "local"):
            m.cache_key = ckey
        m.retrieval = retrieval
        m.validation = validation
        m.followups = followups
        m.duration_ms = duration
        m.input_tokens = gen.input_tokens if gen else 0
        m.output_tokens = gen.output_tokens if gen else 0
        m.cost_usd = gen.cost_usd if gen else 0.0
        for r in rows:
            s.add(Citation(message_id=m.id, chunk_id=r["chunk_id"], evidence_id=r["evidence_id"], path=r["path"],
                           start_line=r["start_line"], end_line=r["end_line"], url=r["url"], link_valid=r["link_valid"],
                           support=r["support"], claim=r["claim"], auto=r["auto"]))
        if gen and used != "extractive":
            thread = s.get(Thread, m.thread_id)
            s.add(UsageEvent(repository_id=thread.repository_id, kind="generate", provider=used, model=m.model,
                             input_tokens=gen.input_tokens, output_tokens=gen.output_tokens, cost_usd=gen.cost_usd))
        s.flush()
        s.refresh(m)
        payload = serialize_message(m)
    if payload["status"] == "failed":
        run.emit("error", {"message": error_note or "No answer could be generated.", "message_obj": payload})
    else:
        run.emit("done", payload)
