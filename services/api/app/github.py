"""Minimal read-only GitHub client for public repositories.

API calls per import: repo metadata, commit for the branch, recursive tree.
File contents come from one tarball at the exact commit via codeload, which
does not count against the REST rate limit.
"""

from __future__ import annotations

import io
import re
import tarfile
import time
from dataclasses import dataclass
from datetime import datetime

import httpx

from .config import settings

API = "https://api.github.com"
_REPO_RE = re.compile(
    r"^(?:https?://)?(?:www\.)?github\.com/([\w.-]+)/([\w.-]+?)(?:\.git)?(?:/.*)?$|^([\w.-]+)/([\w.-]+)$"
)


class GitHubError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def parse_repo(value: str) -> tuple[str, str]:
    m = _REPO_RE.match(value.strip())
    if not m:
        raise GitHubError("That doesn't look like a GitHub repository. Use owner/repo or a github.com URL.", 422)
    owner, name = (m.group(1), m.group(2)) if m.group(1) else (m.group(3), m.group(4))
    return owner, name


@dataclass
class RepoInfo:
    owner: str
    name: str
    default_branch: str
    private: bool
    description: str | None
    html_url: str
    size_kb: int


@dataclass
class CommitInfo:
    sha: str
    message: str
    committed_at: datetime | None


@dataclass
class TreeEntry:
    path: str
    sha: str
    size: int
    mode: str


_cache: dict[str, tuple[float, object]] = {}


def _headers() -> dict[str, str]:
    h = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "repomind"}
    if settings.github_token:
        h["Authorization"] = f"Bearer {settings.github_token}"
    return h


def _get(path: str, ttl: float = 0) -> dict | list:
    if ttl and path in _cache and time.time() - _cache[path][0] < ttl:
        return _cache[path][1]  # type: ignore[return-value]
    try:
        r = httpx.get(f"{API}{path}", headers=_headers(), timeout=30, follow_redirects=True)
    except httpx.HTTPError as e:
        raise GitHubError(f"Couldn't reach GitHub: {e}", 502) from e
    if r.status_code == 404:
        raise GitHubError("Repository or branch not found. It may be private, renamed or misspelled.", 404)
    if r.status_code in (403, 429) and r.headers.get("x-ratelimit-remaining") == "0":
        reset = int(r.headers.get("x-ratelimit-reset", "0"))
        mins = max(1, round((reset - time.time()) / 60))
        raise GitHubError(
            f"GitHub's API rate limit is used up. Try again in about {mins} min, or set REPOMIND_GITHUB_TOKEN.", 429
        )
    if r.status_code >= 400:
        raise GitHubError(f"GitHub responded {r.status_code}: {r.text[:200]}", 502)
    data = r.json()
    if ttl:
        _cache[path] = (time.time(), data)
    return data


def get_repo(owner: str, name: str) -> RepoInfo:
    d = _get(f"/repos/{owner}/{name}", ttl=300)
    assert isinstance(d, dict)
    if d.get("private"):
        raise GitHubError("This repository is private. Private repositories need GitHub sign-in (coming soon).", 403)
    return RepoInfo(
        owner=d["owner"]["login"],
        name=d["name"],
        default_branch=d["default_branch"],
        private=d["private"],
        description=d.get("description"),
        html_url=d["html_url"],
        size_kb=d.get("size", 0),
    )


def list_branches(owner: str, name: str) -> list[str]:
    d = _get(f"/repos/{owner}/{name}/branches?per_page=100", ttl=120)
    assert isinstance(d, list)
    return [b["name"] for b in d]


def resolve_commit(owner: str, name: str, ref: str) -> CommitInfo:
    d = _get(f"/repos/{owner}/{name}/commits/{ref}")
    assert isinstance(d, dict)
    c = d["commit"]
    date = c.get("committer", {}).get("date")
    return CommitInfo(
        sha=d["sha"],
        message=c.get("message", "").split("\n")[0][:300],
        committed_at=datetime.fromisoformat(date.replace("Z", "+00:00")) if date else None,
    )


def get_tree(owner: str, name: str, sha: str) -> tuple[list[TreeEntry], bool]:
    d = _get(f"/repos/{owner}/{name}/git/trees/{sha}?recursive=1")
    assert isinstance(d, dict)
    entries = [
        TreeEntry(path=e["path"], sha=e["sha"], size=e.get("size", 0), mode=e["mode"])
        for e in d.get("tree", [])
        if e["type"] == "blob"
    ]
    return entries, bool(d.get("truncated"))


def download_files(owner: str, name: str, sha: str, wanted: set[str]) -> dict[str, bytes]:
    """Fetch the tarball at `sha` and return the bytes of the wanted paths only."""
    url = f"https://codeload.github.com/{owner}/{name}/tar.gz/{sha}"
    try:
        with httpx.stream("GET", url, headers={"User-Agent": "repomind"}, timeout=120, follow_redirects=True) as r:
            if r.status_code >= 400:
                raise GitHubError(f"Couldn't download the repository archive ({r.status_code}).", 502)
            buf = io.BytesIO()
            for part in r.iter_bytes():
                buf.write(part)
                if buf.tell() > 300 * 1024 * 1024:
                    raise GitHubError("Repository archive is larger than 300 MB.", 413)
    except httpx.HTTPError as e:
        raise GitHubError(f"Couldn't download the repository archive: {e}", 502) from e
    buf.seek(0)
    out: dict[str, bytes] = {}
    with tarfile.open(fileobj=buf, mode="r:gz") as tar:
        for member in tar:
            if not member.isfile():
                continue
            # strip the "<repo>-<sha>/" prefix
            rel = member.name.split("/", 1)[1] if "/" in member.name else member.name
            if rel in wanted:
                f = tar.extractfile(member)
                if f:
                    out[rel] = f.read()
    return out


def blob_url(owner: str, name: str, sha: str, path: str, start: int | None = None, end: int | None = None) -> str:
    from urllib.parse import quote

    url = f"https://github.com/{owner}/{name}/blob/{sha}/{quote(path)}"
    if start:
        url += f"#L{start}" + (f"-L{end}" if end and end != start else "")
    return url
