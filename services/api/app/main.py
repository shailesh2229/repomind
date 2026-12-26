"""RepoMind API. Run: uvicorn app.main:app --port 8000 (from services/api)."""

from __future__ import annotations

import faulthandler
import logging
import signal
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import worker
from .config import settings
from .db import init_db
from .github import GitHubError
from .routes import chat, repos

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("repomind")
faulthandler.register(signal.SIGUSR1, all_threads=True)  # kill -USR1 <pid> dumps every thread's stack


def _warm() -> None:
    try:
        from .embeddings import warm

        warm()
        from .answer.providers import PROVIDERS, pick

        if pick(None) == "local":
            PROVIDERS["local"].warm()
        log.info("models warm")
    except Exception:
        log.exception("warm-up failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    worker.start()
    try:
        repos.ensure_demo()
    except GitHubError as e:
        log.warning("couldn't queue the demo repository: %s", e)
    threading.Thread(target=_warm, daemon=True).start()
    yield
    worker.stop()


app = FastAPI(
    title="RepoMind API",
    version="0.4.0",
    description="Ask questions about a GitHub repository and get answers that cite the exact lines.",
    lifespan=lifespan,
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.cors_origins.split(",") if o.strip()],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(GitHubError)
async def github_error(_: Request, e: GitHubError):
    return JSONResponse({"detail": str(e)}, status_code=e.status)


@app.get("/api/v1/health")
def health():
    return {"ok": True}


app.include_router(repos.router, prefix="/api/v1", tags=["repositories"])
app.include_router(chat.router, prefix="/api/v1", tags=["conversations"])
