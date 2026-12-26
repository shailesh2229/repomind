"""Integration tests against a running API with Campus Connect indexed.

Start the server first (uvicorn app.main:app --port 8000), then:
    pytest tests/test_api_live.py
Skipped automatically when nothing is listening. Uses the extractive provider,
so it needs no model or key and its answers are deterministic.
"""

from __future__ import annotations

import json
import os
import uuid

import httpx
import pytest

BASE = os.environ.get("REPOMIND_API", "http://127.0.0.1:8000/api/v1")
V = {"X-Visitor-Id": "pytest-" + uuid.uuid4().hex[:12]}

try:
    httpx.get(f"{BASE}/health", timeout=2).raise_for_status()
except Exception:  # pragma: no cover
    pytest.skip("API not running", allow_module_level=True)


def demo_repo() -> dict:
    repos = httpx.get(f"{BASE}/repos", headers=V).json()
    demo = next(r for r in repos if r["is_demo"])
    if not demo["active_revision"]:
        pytest.skip("demo repository not indexed yet")
    return demo


def ask(thread_id: str, q: str, provider: str = "extractive") -> dict:
    r = httpx.post(f"{BASE}/threads/{thread_id}/messages", headers=V, json={"content": q, "provider": provider})
    assert r.status_code == 202, r.text
    mid = r.json()["assistant"]["id"]
    events = []
    with httpx.stream("GET", f"{BASE}/messages/{mid}/events", params={"visitor": V["X-Visitor-Id"]}, timeout=120) as s:
        ev = None
        for line in s.iter_lines():
            if line.startswith("event:"):
                ev = line[6:].strip()
            elif line.startswith("data:"):
                events.append(ev)
                if ev in ("done", "error"):
                    return {"events": events, "message": json.loads(line[5:])}
    raise AssertionError("stream ended without done")


def test_demo_repo_is_real_and_pinned():
    demo = demo_repo()
    rev = demo["active_revision"]
    assert demo["full_name"] == "shailesh2229/campus-connect"
    assert len(rev["commit_sha"]) == 40 and rev["file_count"] > 50 and rev["chunk_count"] > 200
    assert any(s["reason"] in ("secret", "dependency", "binary", "generated") for s in rev["skipped"])


def test_search_finds_constant_first():
    demo = demo_repo()
    r = httpx.get(f"{BASE}/repos/{demo['id']}/search", headers=V, params={"q": "MAX_DAYS_APART"}).json()
    top = r["results"][0]
    assert top["path"] == "src/lib/matching.ts" and top["symbol"] == "MAX_DAYS_APART"
    assert "exact" in top["ranks"] and top["url"].endswith(f"/src/lib/matching.ts#L{top['start_line']}")


def test_file_and_graph():
    demo = demo_repo()
    f = httpx.get(f"{BASE}/repos/{demo['id']}/file", headers=V, params={"path": "src/lib/matching.ts"}).json()
    assert "export const MAX_DAYS_APART = 14;" in f["content"]
    g = httpx.get(f"{BASE}/repos/{demo['id']}/graph", headers=V).json()
    assert any(e["target"] == "src/lib/matching.ts" for e in g["edges"])


def test_direct_answer_with_valid_citation():
    demo = demo_repo()
    t = httpx.post(f"{BASE}/threads", headers=V, json={"repository_id": demo["id"]}).json()
    out = ask(t["id"], "What is the value of MAX_DAYS_APART in matching.ts?")
    m = out["message"]
    assert out["events"][0] == "status" and "retrieval" in out["events"] and "token" in out["events"]
    assert m["content"].startswith("`MAX_DAYS_APART` is `14`")
    c = m["citations"][0]
    assert c["link_valid"] and c["supported"] and c["path"] == "src/lib/matching.ts"
    assert c["url"].startswith(f"https://github.com/shailesh2229/campus-connect/blob/{demo['active_revision']['commit_sha']}/")


def test_history_isolation_and_export():
    demo = demo_repo()
    t = httpx.post(f"{BASE}/threads", headers=V, json={"repository_id": demo["id"]}).json()
    ask(t["id"], "What is MATCH_THRESHOLD?")
    other = {"X-Visitor-Id": "pytest-other-" + uuid.uuid4().hex[:8]}
    assert httpx.get(f"{BASE}/threads/{t['id']}", headers=other).status_code == 404
    full = httpx.get(f"{BASE}/threads/{t['id']}", headers=V).json()
    assert [m["role"] for m in full["messages"]] == ["user", "assistant"]
    md = httpx.get(f"{BASE}/threads/{t['id']}/export", headers=V).text
    assert md.startswith("# What is MATCH_THRESHOLD?") and "github.com/shailesh2229/campus-connect/blob/" in md


def test_regenerate_and_feedback():
    demo = demo_repo()
    t = httpx.post(f"{BASE}/threads", headers=V, json={"repository_id": demo["id"]}).json()
    first = ask(t["id"], "What is MAX_DAYS_APART?")["message"]
    r = httpx.post(f"{BASE}/messages/{first['id']}/regenerate", headers=V, json={"provider": "extractive"})
    assert r.status_code == 202
    new_id = r.json()["assistant"]["id"]
    with httpx.stream("GET", f"{BASE}/messages/{new_id}/events", params={"visitor": V["X-Visitor-Id"]}, timeout=60) as s:
        for _ in s.iter_lines():
            pass
    msgs = httpx.get(f"{BASE}/threads/{t['id']}", headers=V).json()["messages"]
    assert [m["id"] for m in msgs][1] == new_id and len(msgs) == 2
    assert httpx.post(f"{BASE}/messages/{new_id}/feedback", headers=V, json={"value": "up"}).json() == {"feedback": "up"}


def test_validation_errors():
    demo = demo_repo()
    t = httpx.post(f"{BASE}/threads", headers=V, json={"repository_id": demo["id"]}).json()
    assert httpx.post(f"{BASE}/threads/{t['id']}/messages", headers=V, json={"content": "x" * 5000}).status_code == 422
    assert httpx.get(f"{BASE}/repos", headers={"X-Visitor-Id": "bad"}).status_code == 400
    assert httpx.post(f"{BASE}/repos/preview", json={"url": "nonsense"}).status_code == 422
    assert httpx.delete(f"{BASE}/repos/{demo['id']}", headers=V).status_code == 403


def test_other_visitors_cannot_touch_a_conversation():
    """Threads, messages and their streams belong to one visitor id; others get 404, not 403."""
    demo = demo_repo()
    t = httpx.post(f"{BASE}/threads", headers=V, json={"repository_id": demo["id"]}).json()
    mid = ask(t["id"], "What is MAX_DAYS_APART?")["message"]["id"]
    other = {"X-Visitor-Id": "pytest-intruder-" + uuid.uuid4().hex[:8]}
    tid = t["id"]
    assert httpx.get(f"{BASE}/threads/{tid}", headers=other).status_code == 404
    assert httpx.get(f"{BASE}/threads/{tid}/export", headers=other).status_code == 404
    assert httpx.patch(f"{BASE}/threads/{tid}", headers=other, json={"title": "mine now"}).status_code == 404
    assert httpx.post(f"{BASE}/threads/{tid}/messages", headers=other, json={"content": "hi"}).status_code == 404
    assert httpx.delete(f"{BASE}/threads/{tid}", headers=other).status_code == 404
    assert httpx.post(f"{BASE}/messages/{mid}/regenerate", headers=other, json={}).status_code == 404
    assert httpx.post(f"{BASE}/messages/{mid}/feedback", headers=other, json={"value": "down"}).status_code == 404
    assert httpx.post(f"{BASE}/messages/{mid}/cancel", headers=other).status_code == 404
    assert httpx.get(f"{BASE}/messages/{mid}/events", params={"visitor": other["X-Visitor-Id"]}).status_code == 404
    assert tid not in [x["id"] for x in httpx.get(f"{BASE}/threads", headers=other).json()]
    # the owner still sees it untouched
    full = httpx.get(f"{BASE}/threads/{tid}", headers=V).json()
    assert full["title"] != "mine now" and len(full["messages"]) == 2


def test_only_the_importer_can_cancel_or_delete():
    demo = demo_repo()
    other = {"X-Visitor-Id": "pytest-intruder-" + uuid.uuid4().hex[:8]}
    assert httpx.delete(f"{BASE}/repos/{demo['id']}", headers=other).status_code == 403
    jobs = httpx.get(f"{BASE}/repos/{demo['id']}/jobs", headers=V).json()
    if jobs:
        assert httpx.post(f"{BASE}/jobs/{jobs[0]['id']}/cancel", headers=other).status_code == 403


def test_thread_is_usable_immediately_after_creation():
    """Regression: the session used to commit after the 201 was sent, so a fast client got 404."""
    demo = demo_repo()
    for _ in range(15):
        t = httpx.post(f"{BASE}/threads", headers=V, json={"repository_id": demo["id"]}).json()
        assert httpx.get(f"{BASE}/threads/{t['id']}", headers=V).status_code == 200
        httpx.delete(f"{BASE}/threads/{t['id']}", headers=V)
