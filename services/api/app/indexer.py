"""The indexing pipeline: Resolve → Filter → Parse → Split → Annotate → Embed → Publish.

Each job builds a new Revision pinned to one commit. Readers keep using the
previous active revision until Publish swaps `repositories.active_revision_id`
in one transaction, so a half-built index is never served.

Incremental: files whose blob SHA is unchanged since the last ready revision
copy their chunks and embeddings instead of being parsed and embedded again.
"""

from __future__ import annotations

import logging
import time
from collections import Counter
from datetime import datetime, timezone

from sqlalchemy import delete, select, update

from . import github
from .config import settings
from .db import session_scope
from .embeddings import approx_tokens, embed_passages
from .filters import Decision, classify, summarize_skipped
from .models import Chunk, File, IndexJob, Repository, Revision, Thread, UsageEvent
from .parsing import PARSER_VERSION, ChunkData, embed_text, parse_file

log = logging.getLogger("repomind.indexer")

STAGES = ["Resolve", "Filter", "Parse", "Split", "Annotate", "Embed", "Publish"]


class Canceled(Exception):
    pass


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _update_job(job_id: int, **fields) -> None:
    with session_scope() as s:
        s.execute(update(IndexJob).where(IndexJob.id == job_id).values(**fields))


def _stage(job_id: int, idx: int, progress: float = 0.0, **counts) -> None:
    with session_scope() as s:
        job = s.get(IndexJob, job_id)
        if job is None:
            raise Canceled()
        if job.status == "canceled":
            raise Canceled()
        job.stage = STAGES[idx]
        job.stage_index = idx
        job.progress = round(progress, 3)
        if counts:
            job.counts = {**(job.counts or {}), **counts}


def run_job(job_id: int) -> None:
    started = time.time()
    try:
        _run(job_id)
        log.info("job %s finished in %.1fs", job_id, time.time() - started)
    except Canceled:
        _update_job(job_id, status="canceled", finished_at=utcnow())
    except github.GitHubError as e:
        log.warning("job %s failed: %s", job_id, e)
        _fail(job_id, str(e))
    except Exception as e:  # keep the worker alive and the error visible
        log.exception("job %s crashed", job_id)
        _fail(job_id, f"Indexing failed: {type(e).__name__}: {e}")


def _fail(job_id: int, message: str) -> None:
    with session_scope() as s:
        job = s.get(IndexJob, job_id)
        if job is None:
            return
        job.status = "failed"
        job.error = message
        job.finished_at = utcnow()
        if job.revision_id:
            rev = s.get(Revision, job.revision_id)
            if rev is not None and rev.status != "ready":
                rev.status = "failed"


def _run(job_id: int) -> None:
    with session_scope() as s:
        job = s.get(IndexJob, job_id)
        assert job is not None
        repo = s.get(Repository, job.repository_id)
        assert repo is not None
        owner, name, branch, pinned, excluded = repo.owner, repo.name, job.branch, job.commit_sha, set(job.excluded_paths or [])
        repo_id = repo.id

    # ---- Resolve
    _stage(job_id, 0, 0.1)
    commit = github.resolve_commit(owner, name, pinned or branch)
    _update_job(job_id, commit_sha=commit.sha)

    with session_scope() as s:
        existing = s.scalar(
            select(Revision).where(
                Revision.repository_id == repo_id,
                Revision.commit_sha == commit.sha,
                Revision.parser_version == PARSER_VERSION,
                Revision.embedding_model == settings.embedding_model,
            )
        )
        if existing is not None and existing.status == "ready" and not excluded:
            # Already indexed at this commit: just make it active.
            _publish(s, job_id, repo_id, existing.id)
            job = s.get(IndexJob, job_id)
            job.status, job.stage, job.stage_index, job.progress = "done", "Publish", 6, 1.0
            job.revision_id = existing.id
            job.counts = {**(job.counts or {}), "up_to_date": True, "files": existing.file_count, "chunks": existing.chunk_count}
            job.finished_at = utcnow()
            return
        if existing is not None:
            s.delete(existing)
            s.flush()
        rev = Revision(
            repository_id=repo_id,
            branch=branch,
            commit_sha=commit.sha,
            commit_message=commit.message,
            committed_at=commit.committed_at,
            parser_version=PARSER_VERSION,
            embedding_model=settings.embedding_model,
            status="indexing",
        )
        s.add(rev)
        s.flush()
        rev_id = rev.id
        s.get(IndexJob, job_id).revision_id = rev_id

        # Previous ready revision of this repo: source of reusable blobs and chunks.
        prev_id = s.scalar(
            select(Revision.id)
            .where(Revision.repository_id == repo_id, Revision.status == "ready",
                   Revision.parser_version == PARSER_VERSION, Revision.embedding_model == settings.embedding_model)
            .order_by(Revision.published_at.desc().nulls_last(), Revision.id.desc())
            .limit(1)
        )
    _stage(job_id, 0, 1.0)

    # ---- Filter
    _stage(job_id, 1, 0.1)
    tree, truncated = github.get_tree(owner, name, commit.sha)
    decisions: list[tuple[Decision, github.TreeEntry]] = []
    for entry in tree:
        if entry.mode == "120000":  # symlink
            continue
        d = classify(entry.path, entry.size, settings.max_file_bytes)
        if d.include and entry.path in excluded:
            d = Decision(entry.path, False, "excluded", "Deselected before import")
        decisions.append((d, entry))
    included = [(d, e) for d, e in decisions if d.include]
    if len(included) > settings.max_files_per_import:
        for d, _ in included[settings.max_files_per_import :]:
            d.include, d.reason, d.detail = False, "limit", f"Above the {settings.max_files_per_import}-file import limit"
        included = included[: settings.max_files_per_import]
    skipped = summarize_skipped([d for d, _ in decisions])
    if truncated:
        skipped.insert(0, {"path": "(tree)", "reason": "limit", "detail": "GitHub truncated the file list", "count": 0})
    _stage(job_id, 1, 1.0, files_total=len(tree), files_included=len(included), files_skipped=len(decisions) - len(included))
    if not included:
        raise github.GitHubError("No supported source files found in this repository.", 422)

    # ---- Parse (fetch + decode)
    _stage(job_id, 2, 0.05)
    reuse_files: dict[tuple[str, str], int] = {}
    if prev_id:
        with session_scope() as s:
            for fid, path, blob in s.execute(select(File.id, File.path, File.blob_sha).where(File.revision_id == prev_id)):
                reuse_files[(path, blob)] = fid
    need = {e.path for _, e in included if (e.path, e.sha) not in reuse_files}
    blobs = github.download_files(owner, name, commit.sha, need) if need else {}
    _stage(job_id, 2, 0.6, files_reused=len(included) - len(need), files_downloaded=len(blobs))

    texts: dict[str, str] = {}
    for d, e in included:
        if e.path not in need:
            continue
        raw = blobs.get(e.path)
        if raw is None:
            continue
        if b"\x00" in raw[:8000]:
            skipped.append({"path": e.path, "reason": "binary", "detail": "Binary content", "count": 1})
            continue
        texts[e.path] = raw.decode("utf-8", errors="replace").replace("\r\n", "\n")
    _stage(job_id, 2, 1.0)

    # ---- Split
    _stage(job_id, 3, 0.0)
    parsed = {}
    for i, (d, e) in enumerate(included):
        if e.path in texts:
            parsed[e.path] = parse_file(e.path, d.language or "text", texts[e.path])
        if i % 25 == 0:
            _stage(job_id, 3, i / max(1, len(included)))
    _stage(job_id, 3, 1.0)

    # ---- Annotate: write files + chunks (copying reused ones), collect stats
    _stage(job_id, 4, 0.0)
    languages: Counter[str] = Counter()
    total_lines = 0
    new_chunk_ids: list[int] = []
    with session_scope() as s:
        for i, (d, e) in enumerate(included):
            key = (e.path, e.sha)
            if key in reuse_files:
                old = s.get(File, reuse_files[key])
                f = File(revision_id=rev_id, path=e.path, blob_sha=e.sha, language=old.language, size=old.size,
                         line_count=old.line_count, content=old.content, parse_status=old.parse_status,
                         imports=old.imports, symbols=old.symbols)
                s.add(f)
                s.flush()
                olds = s.scalars(select(Chunk).where(Chunk.file_id == old.id)).all()
                s.add_all(
                    Chunk(revision_id=rev_id, file_id=f.id, path=c.path, language=c.language, symbol=c.symbol, kind=c.kind,
                          start_line=c.start_line, end_line=c.end_line, content=c.content, content_hash=c.content_hash,
                          search_text=c.search_text, embedding=c.embedding)
                    for c in olds
                )
            elif e.path in parsed:
                text = texts[e.path]
                pf = parsed[e.path]
                lc = text.count("\n") + (0 if text.endswith("\n") or not text else 1)
                f = File(revision_id=rev_id, path=e.path, blob_sha=e.sha, language=d.language or "text", size=e.size,
                         line_count=lc, content=text, parse_status=pf.status, imports=pf.imports, symbols=pf.symbols)
                s.add(f)
                s.flush()
                chunks = [_chunk_row(rev_id, f.id, e.path, f.language, c) for c in pf.chunks]
                s.add_all(chunks)
                s.flush()
                new_chunk_ids.extend(c.id for c in chunks)
            else:
                continue
            languages[f.language] += f.line_count
            total_lines += f.line_count
            if i % 25 == 0:
                s.flush()
                _stage(job_id, 4, i / max(1, len(included)))
    _stage(job_id, 4, 1.0, chunks_new=len(new_chunk_ids))

    # ---- Embed (reuse vectors by content hash from any earlier revision of this repo)
    _stage(job_id, 5, 0.0)
    embedded = reused_vectors = 0
    with session_scope() as s:
        todo = s.scalars(select(Chunk).where(Chunk.revision_id == rev_id, Chunk.embedding.is_(None))).all()
        hashes = list({c.content_hash for c in todo})
        known: dict[str, list[float]] = {}
        for i in range(0, len(hashes), 500):
            rows = s.execute(
                select(Chunk.content_hash, Chunk.embedding)
                .join(Revision, Revision.id == Chunk.revision_id)
                .where(Revision.repository_id == repo_id, Chunk.content_hash.in_(hashes[i : i + 500]),
                       Chunk.embedding.is_not(None), Revision.embedding_model == settings.embedding_model)
                .distinct(Chunk.content_hash)
            ).all()
            known.update({h: v for h, v in rows})
        pending = []
        for c in todo:
            if c.content_hash in known:
                c.embedding = known[c.content_hash]
                reused_vectors += 1
            else:
                pending.append(c)
        s.flush()
        token_count = 0
        batch = 32
        for i in range(0, len(pending), batch):
            group = pending[i : i + batch]
            inputs = [embed_text(c.path, c.symbol, c.kind, c.content) for c in group]
            token_count += sum(approx_tokens(t) for t in inputs)
            for c, vec in zip(group, embed_passages(inputs)):
                c.embedding = vec
            embedded += len(group)
            s.flush()
            s.commit()
            _stage(job_id, 5, embedded / max(1, len(pending)), chunks_embedded=embedded)
        if embedded:
            s.add(UsageEvent(repository_id=repo_id, kind="embed", provider="fastembed", model=settings.embedding_model,
                             input_tokens=token_count, cost_usd=token_count / 1e6 * settings.embed_rate_per_mtok))
    _stage(job_id, 5, 1.0, chunks_embedded=embedded, vectors_reused=reused_vectors)

    # ---- Publish
    _stage(job_id, 6, 0.3)
    with session_scope() as s:
        rev = s.get(Revision, rev_id)
        rev.file_count = s.query(File).filter(File.revision_id == rev_id).count()
        rev.chunk_count = s.query(Chunk).filter(Chunk.revision_id == rev_id).count()
        rev.line_count = total_lines
        rev.languages = dict(languages.most_common())
        rev.skipped = skipped
        rev.status = "ready"
        rev.published_at = utcnow()
        switched = _publish(s, job_id, repo_id, rev_id)
        job = s.get(IndexJob, job_id)
        job.status, job.stage, job.stage_index, job.progress = "done", "Publish", 6, 1.0
        job.counts = {**(job.counts or {}), "files": rev.file_count, "chunks": rev.chunk_count, "lines": total_lines,
                      "published": switched}
        job.finished_at = utcnow()
    _prune(repo_id)


def _chunk_row(rev_id: int, file_id: int, path: str, language: str, c: ChunkData) -> Chunk:
    return Chunk(revision_id=rev_id, file_id=file_id, path=path, language=language, symbol=c.symbol, kind=c.kind,
                 start_line=c.start_line, end_line=c.end_line, content=c.content, content_hash=c.content_hash,
                 search_text=c.search_text)


def _publish(s, job_id: int, repo_id: int, rev_id: int) -> bool:
    """Switch the active revision unless a newer job already published one."""
    repo = s.get(Repository, repo_id, with_for_update=True)
    job = s.get(IndexJob, job_id)
    rev = s.get(Revision, rev_id)
    active = s.get(Revision, repo.active_revision_id) if repo.active_revision_id else None
    if active is not None and active.id != rev_id and not (job and job.kind == "pinned"):
        # a sync that resolved an older commit than the one already served must not roll it back
        if active.branch == rev.branch and active.committed_at and rev.committed_at and active.committed_at > rev.committed_at:
            return False
    if repo.active_revision_id and repo.active_revision_id != rev_id:
        newer = s.scalar(
            select(IndexJob.id).where(IndexJob.repository_id == repo_id, IndexJob.status == "done",
                                      IndexJob.revision_id == repo.active_revision_id, IndexJob.id > job_id).limit(1)
        )
        if newer:
            return False
    repo.active_revision_id = rev_id
    repo.branch = rev.branch
    return True


def _prune(repo_id: int, keep: int = 3) -> None:
    """Drop old revisions nobody is looking at (no threads, not active)."""
    with session_scope() as s:
        repo = s.get(Repository, repo_id)
        revs = s.scalars(
            select(Revision).where(Revision.repository_id == repo_id).order_by(Revision.id.desc())
        ).all()
        used = set(s.scalars(select(Thread.revision_id).where(Thread.repository_id == repo_id)).all())
        ready_seen = 0
        for r in revs:
            if r.status == "ready":
                ready_seen += 1
            if r.id == repo.active_revision_id or r.id in used or r.status == "indexing":
                continue
            if ready_seen > keep or r.status == "failed":
                s.execute(delete(Revision).where(Revision.id == r.id))
