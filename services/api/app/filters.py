"""Import preview rules: which paths are read, and why the rest are skipped."""

from __future__ import annotations

import posixpath
from dataclasses import dataclass

LANGUAGES = {
    ".ts": "typescript",
    ".mts": "typescript",
    ".cts": "typescript",
    ".tsx": "tsx",
    ".js": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".jsx": "javascript",
    ".md": "markdown",
    ".mdx": "markdown",
    ".json": "json",
    ".css": "css",
    ".scss": "css",
    ".sql": "sql",
    ".prisma": "prisma",
    ".py": "python",
    ".yml": "yaml",
    ".yaml": "yaml",
    ".toml": "toml",
    ".html": "html",
    ".sh": "shell",
    ".graphql": "graphql",
}
# Parsed into symbols with Tree-sitter; everything else uses bounded line windows.
SYMBOL_LANGUAGES = {"typescript", "tsx", "javascript"}

DEPENDENCY_DIRS = {"node_modules", "vendor", "bower_components", ".venv", "venv", "__pycache__", ".yarn", ".pnpm-store"}
GENERATED_DIRS = {"dist", "build", "out", ".next", ".nuxt", ".turbo", ".vercel", "coverage", ".cache", ".output"}
LOCKFILES = {"package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb", "poetry.lock", "Cargo.lock", "composer.lock"}
SECRET_NAMES = {"id_rsa", "id_ed25519", "credentials", "credentials.json", "secrets.json", "service-account.json"}
SECRET_EXT = {".pem", ".key", ".p12", ".pfx", ".keystore", ".jks"}
BINARY_EXT = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".avif", ".bmp", ".pdf", ".zip", ".gz", ".tar",
    ".woff", ".woff2", ".ttf", ".otf", ".eot", ".mp4", ".mp3", ".wav", ".mov", ".webm", ".wasm", ".exe", ".dll",
    ".so", ".dylib", ".jar", ".class", ".psd", ".sqlite", ".db",
}


@dataclass
class Decision:
    path: str
    include: bool
    reason: str | None = None  # dependency|secret|binary|generated|oversized|unsupported|excluded
    detail: str | None = None
    language: str | None = None


def classify(path: str, size: int, max_bytes: int) -> Decision:
    parts = path.split("/")
    base = parts[-1]
    lower = base.lower()
    ext = posixpath.splitext(lower)[1]

    if any(p in DEPENDENCY_DIRS for p in parts[:-1]):
        return Decision(path, False, "dependency", "Third-party dependency folder")
    if lower == ".env" or lower.startswith(".env.") or lower.endswith(".env") or lower in SECRET_NAMES or ext in SECRET_EXT:
        return Decision(path, False, "secret", "May contain credentials — never read or sent")
    if any(p in GENERATED_DIRS for p in parts[:-1]) or base in LOCKFILES or lower.endswith((".min.js", ".map", ".d.ts.map")):
        return Decision(path, False, "generated", "Build output or lockfile")
    if ext in BINARY_EXT:
        return Decision(path, False, "binary", "Binary or media file")
    if size > max_bytes:
        return Decision(path, False, "oversized", f"{size // 1024} KB is above the {max_bytes // 1024} KB limit")
    lang = LANGUAGES.get(ext)
    if lang is None:
        if base in {"Dockerfile", "Makefile"}:
            lang = "shell"
        else:
            return Decision(path, False, "unsupported", "File type not indexed yet")
    return Decision(path, True, language=lang)


def summarize_skipped(decisions: list[Decision], limit: int = 200) -> list[dict]:
    """Collapse skipped paths under common folders so huge folders show as one row."""
    rows: dict[str, dict] = {}
    for d in decisions:
        if d.include:
            continue
        key = d.path
        parts = d.path.split("/")
        for marker in (DEPENDENCY_DIRS | GENERATED_DIRS):
            if marker in parts[:-1]:
                key = "/".join(parts[: parts.index(marker) + 1]) + "/"
                break
        row = rows.setdefault(key, {"path": key, "reason": d.reason, "detail": d.detail, "count": 0})
        row["count"] += 1
    out = sorted(rows.values(), key=lambda r: (r["reason"] != "secret", r["path"]))
    return out[:limit]
