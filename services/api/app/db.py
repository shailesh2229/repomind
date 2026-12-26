"""Database engine. Starts an embedded PostgreSQL + pgvector when no URL is configured."""

from __future__ import annotations

import logging
from contextlib import contextmanager
from typing import Iterator

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import settings

log = logging.getLogger("repomind.db")
_server = None


def _database_url() -> str:
    global _server
    if settings.database_url:
        return settings.database_url
    import pgserver  # embedded Postgres 16 with pgvector bundled

    settings.data_dir.mkdir(parents=True, exist_ok=True)
    _server = pgserver.get_server(str(settings.data_dir / "pg"), cleanup_mode=None)
    uri = _server.get_uri()  # postgresql://postgres:@/postgres?host=/path
    log.info("embedded postgres at %s", settings.data_dir / "pg")
    return uri.replace("postgresql://", "postgresql+psycopg://", 1)


class Base(DeclarativeBase):
    pass


engine = create_engine(_database_url(), pool_pre_ping=True, pool_size=10, max_overflow=10)
SessionLocal = sessionmaker(engine, expire_on_commit=False)


def init_db() -> None:
    from . import models  # noqa: F401  (register tables)

    with engine.begin() as conn:
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    Base.metadata.create_all(engine)
    # Idempotent column additions for databases created by an earlier version.
    with engine.begin() as conn:
        for stmt in _MIGRATIONS:
            conn.execute(text(stmt))


_MIGRATIONS = [
    "ALTER TABLE citations ADD COLUMN IF NOT EXISTS auto BOOLEAN DEFAULT false",
    "ALTER TABLE repositories ADD COLUMN IF NOT EXISTS created_by VARCHAR(64)",
    "CREATE INDEX IF NOT EXISTS ix_repositories_created_by ON repositories (created_by)",
    "ALTER TABLE messages ADD COLUMN IF NOT EXISTS cache_key VARCHAR(64)",
    "CREATE INDEX IF NOT EXISTS ix_messages_cache_key ON messages (cache_key)",
]


@contextmanager
def session_scope() -> Iterator[Session]:
    s = SessionLocal()
    try:
        yield s
        s.commit()
    except Exception:
        s.rollback()
        raise
    finally:
        s.close()


def get_session() -> Iterator[Session]:
    # Routes use Depends(get_session, scope="function"), so this commits before the
    # response is sent: a client that creates a thread can use it straight away.
    with session_scope() as s:
        yield s
