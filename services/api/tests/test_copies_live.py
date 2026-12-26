"""Two copies of the API on one database, as a host that scales out runs them.

    REPOMIND_API=http://127.0.0.1:8001/api/v1 REPOMIND_API_2=http://127.0.0.1:8002/api/v1 pytest tests/test_copies_live.py
Skipped unless both are set and answering.
"""

import json
import os
import uuid

import httpx
import pytest

A, B = os.environ.get("REPOMIND_API", ""), os.environ.get("REPOMIND_API_2", "")
V = {"X-Visitor-Id": "pytest-" + uuid.uuid4().hex[:12]}
try:
    for url in (A, B):
        httpx.get(f"{url}/health", timeout=2).raise_for_status()
except Exception:  # pragma: no cover
    pytest.skip("two copies are not running", allow_module_level=True)


def test_an_answer_written_by_one_copy_can_be_followed_on_the_other():
    demo = next(r for r in httpx.get(f"{A}/repos", headers=V).json() if r["is_demo"])
    t = httpx.post(f"{A}/threads", headers=V, json={"repository_id": demo["id"]}).json()
    for i in range(5):
        q = {"content": f"How are lost items matched with found ones? ({i})", "provider": "extractive", "fresh": True}
        mid = httpx.post(f"{A}/threads/{t['id']}/messages", headers=V, json=q, timeout=20).json()["assistant"]["id"]
        with httpx.stream("GET", f"{B}/messages/{mid}/events", params={"visitor": V["X-Visitor-Id"]}, timeout=30) as s:
            lines = [x for x in s.iter_lines() if x.startswith(("event:", "data:"))]
        assert lines[-2].endswith("done"), lines[-2:]
        m = json.loads(lines[-1][5:])
        assert m["status"] == "complete" and m["content"]


def test_the_demo_was_indexed_once():
    demo = next(r for r in httpx.get(f"{B}/repos", headers=V).json() if r["is_demo"])
    assert demo["latest_job"]["status"] == "done" and demo["latest_job"]["error"] is None
