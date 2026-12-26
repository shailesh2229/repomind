"""In-process job worker.

Jobs live in Postgres (`index_jobs`), claimed with FOR UPDATE SKIP LOCKED, so a
separate worker process or several API copies can share the queue. The copy that
runs a job holds a lock on it, so the others only restart jobs whose copy died.
"""

from __future__ import annotations

import logging
import threading
import time
from typing import Callable

from sqlalchemy import select, update

from .db import hold, if_free, session_scope
from .indexer import run_job, utcnow
from .models import IndexJob

log = logging.getLogger("repomind.worker")
_wake = threading.Event()
_stop = threading.Event()
_thread: threading.Thread | None = None
RECOVER_EVERY_S = 30.0


def _key(job_id: int) -> str:
    return f"index-job:{job_id}"


def notify() -> None:
    _wake.set()


def _claim() -> tuple[int, Callable[[], None]] | None:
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
        release = hold(_key(job.id))  # before anyone can see it as running
        try:
            job.status = "running"
            job.started_at = utcnow()
            job.stage, job.stage_index, job.progress = "Resolve", 0, 0.0
            s.commit()
        except Exception:
            release()
            raise
        return job.id, release


def _loop() -> None:
    recovered = 0.0
    while not _stop.is_set():
        claimed = None
        try:
            if time.monotonic() - recovered > RECOVER_EVERY_S:
                recovered = time.monotonic()
                recover_stale()
            claimed = _claim()
        except Exception:
            log.exception("claim failed")
        if claimed is None:
            _wake.wait(timeout=2.0)
            _wake.clear()
            continue
        job_id, release = claimed
        log.info("running job %s", job_id)
        try:
            run_job(job_id)
        finally:
            release()


def recover_stale() -> None:
    """Queues jobs again that were left 'running' by a copy that is gone."""
    with session_scope() as s:
        running = list(s.scalars(select(IndexJob.id).where(IndexJob.status == "running")))
    for job_id in running:
        with if_free(_key(job_id)) as free:
            if not free:
                continue
            with session_scope() as s:
                s.execute(update(IndexJob).where(IndexJob.id == job_id, IndexJob.status == "running")
                          .values(status="queued", stage="queued", stage_index=-1, progress=0))


def start() -> None:
    global _thread
    if _thread and _thread.is_alive():
        return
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
