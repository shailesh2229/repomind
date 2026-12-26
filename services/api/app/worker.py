"""In-process job worker.

Jobs live in Postgres (`index_jobs`), claimed with FOR UPDATE SKIP LOCKED, so a
separate worker process (services/worker) or several API replicas can share the
queue safely. Locally one background thread is enough.
"""

from __future__ import annotations

import logging
import threading
import time

from sqlalchemy import select, update

from .db import session_scope
from .indexer import run_job, utcnow
from .models import IndexJob

log = logging.getLogger("repomind.worker")
_wake = threading.Event()
_stop = threading.Event()
_thread: threading.Thread | None = None


def notify() -> None:
    _wake.set()


def _claim() -> int | None:
    with session_scope() as s:
        job = s.scalar(
            select(IndexJob)
            .where(IndexJob.status == "queued")
            .order_by(IndexJob.id)
            .with_for_update(skip_locked=True)
            .limit(1)
        )
        if job is None:
            return None
        job.status = "running"
        job.started_at = utcnow()
        job.stage, job.stage_index, job.progress = "Resolve", 0, 0.0
        return job.id


def _loop() -> None:
    while not _stop.is_set():
        try:
            job_id = _claim()
        except Exception:
            log.exception("claim failed")
            job_id = None
        if job_id is None:
            _wake.wait(timeout=2.0)
            _wake.clear()
            continue
        log.info("running job %s", job_id)
        run_job(job_id)


def recover_stale() -> None:
    """Jobs left 'running' by a previous process are re-queued on startup."""
    with session_scope() as s:
        s.execute(update(IndexJob).where(IndexJob.status == "running").values(status="queued", stage="queued", stage_index=-1, progress=0))


def start() -> None:
    global _thread
    if _thread and _thread.is_alive():
        return
    recover_stale()
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="repomind-worker", daemon=True)
    _thread.start()


def stop() -> None:
    _stop.set()
    _wake.set()
    if _thread:
        _thread.join(timeout=5)


if __name__ == "__main__":  # standalone worker: python -m app.worker
    logging.basicConfig(level=logging.INFO)
    from .db import init_db

    init_db()
    start()
    while True:
        time.sleep(3600)
