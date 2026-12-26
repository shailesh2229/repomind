"""Campus Connect benchmark for RepoMind.

Asks every question in campus_connect.json through the running API (the same path the
web app uses) and measures:

  Hit@5               answerable questions where a gold file is in the top 5 retrieved passages
  Answer accuracy     answerable questions answered (not abstained) with every required fact
  Valid links         accepted citations whose path exists at the commit and whose lines are in range
  Citation support    accepted citations whose lines contain the claim's identifiers/numbers/terms
  Missing evidence    unanswerable questions that got the "couldn't find this" answer
  False abstention    answerable questions that wrongly got the "couldn't find this" answer

Usage:
  python evals/run_eval.py --provider local
  python evals/run_eval.py --provider extractive --verify-github   # also HEAD-checks every link on github.com

Standard library only. Results go to evals/results/.
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
LINK = re.compile(r"^https://github\.com/[\w.-]+/[\w.-]+/blob/[0-9a-f]{40}/[^#\s]+#L\d+(-L\d+)?$")


class Api:
    def __init__(self, base: str, visitor: str):
        self.base = base.rstrip("/")
        self.visitor = visitor

    def call(self, method: str, path: str, body: dict | None = None):
        req = urllib.request.Request(
            self.base + path,
            method=method,
            data=json.dumps(body).encode() if body is not None else None,
            headers={"Content-Type": "application/json", "X-Visitor-Id": self.visitor},
        )
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read() or b"null")


def ask(api: Api, thread_id: str, question: str, provider: str, timeout_s: float) -> dict:
    started = time.time()
    res = api.call("POST", f"/threads/{thread_id}/messages", {"content": question, "provider": provider, "fresh": True})
    mid = res["assistant"]["id"]
    while time.time() - started < timeout_s:
        time.sleep(0.5)
        thread = api.call("GET", f"/threads/{thread_id}")
        msg = next(m for m in thread["messages"] if m["id"] == mid)
        if msg["status"] != "streaming":
            msg["_wall_ms"] = int((time.time() - started) * 1000)
            return msg
    api.call("POST", f"/messages/{mid}/cancel")
    raise TimeoutError(f"no answer after {timeout_s:.0f}s")


def github_ok(url: str, cache: dict) -> bool:
    page = url.split("#")[0]
    if page not in cache:
        req = urllib.request.Request(page, method="HEAD", headers={"User-Agent": "repomind-eval"})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                cache[page] = r.status == 200
        except urllib.error.HTTPError as e:
            cache[page] = False if e.code == 404 else None  # None: couldn't tell (rate limit etc.)
        except Exception:
            cache[page] = None
        time.sleep(0.3)
    return cache[page]


def pct(n: int, d: int) -> str:
    return "n/a" if d == 0 else f"{100 * n / d:.1f}% ({n}/{d})"


def fmt_s(v) -> str:
    return "—" if v is None else f"{v} s"


_NEG = re.compile(r"\b(no|not|cannot|can't|can ?not|never|only|isn't|doesn't|won't)\b", re.I)


def grade(q: dict, text: str) -> bool | None:
    """All required facts present; for yes/no questions the first sentence must also say the right thing."""
    if not q["must"]:
        return None
    if not all(re.search(p, text, re.I) for p in q["must"]):
        return False
    polarity = q.get("polarity")
    if polarity:
        first = re.split(r"(?<=[.!?])\s|\n", text.strip(), maxsplit=1)[0]
        says_yes = bool(re.match(r"\W*yes\b", first, re.I))
        says_no = bool(re.match(r"\W*no\b", first, re.I)) or bool(_NEG.search(first))
        if polarity == "no" and (says_yes or not says_no):
            return False
        if polarity == "yes" and (re.match(r"\W*no\b", first, re.I) or (not says_yes and _NEG.search(first))):
            return False
    return True


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", default="http://127.0.0.1:8000/api/v1")
    ap.add_argument("--provider", default="auto", choices=["auto", "anthropic", "local", "extractive"])
    ap.add_argument("--only", nargs="*", help="question ids to run")
    ap.add_argument("--timeout", type=float, default=240)
    ap.add_argument("--regrade", metavar="RESULTS_JSON", help="re-score a saved run with the current rules")
    ap.add_argument("--verify-github", action="store_true", help="HEAD-request every cited file on github.com")
    args = ap.parse_args()

    spec = json.loads((HERE / "campus_connect.json").read_text())
    questions = [q for q in spec["questions"] if not args.only or q["id"] in args.only]
    by_id = {q["id"]: q for q in spec["questions"]}
    if args.regrade:
        # re-score stored answers with the current grading rules; nothing is asked again
        data = json.loads(Path(args.regrade).read_text())
        rows, rev = data["rows"], {"commit_sha": data["summary"]["commit"]}
        args.provider = data["summary"]["provider"]
        for r in rows:
            if "error" not in r:
                r["facts_ok"] = grade(by_id[r["id"]], r["answer"])
    else:
        api = Api(args.api, "eval-" + uuid.uuid4().hex[:16])
        owner, name = spec["repo"].split("/")
        repo = api.call("GET", f"/repos/lookup/{owner}/{name}")
        rev = repo.get("active_revision") or {}
        if rev.get("commit_sha") != spec["commit"]:
            print(f"warning: index is at {rev.get('commit_sha', '?')[:7]}, gold answers were written for {spec['commit'][:7]}")

        threads: dict[str, str] = {}
        rows = []
        gh_cache: dict[str, bool | None] = {}
        for q in questions:
            parent = q.get("followup_of")
            if parent and parent in threads:
                tid = threads[parent]
            else:
                tid = api.call("POST", "/threads", {"repository_id": repo["id"]})["id"]
            threads[q["id"]] = tid
            try:
                m = ask(api, tid, q["q"], args.provider, args.timeout)
            except Exception as e:  # noqa: BLE001
                print(f"{q['id']}  ERROR  {e}")
                rows.append({"id": q["id"], "error": str(e), "answerable": q["answerable"]})
                continue

            evidence = (m.get("retrieval") or {}).get("evidence") or []
            top5 = [e["path"] for e in evidence[:5]]
            abstained = m.get("answer_status") == "insufficient"
            text = m.get("content") or ""
            facts_ok = grade(q, text)
            cits = m.get("citations") or []
            link_fmt = [bool(LINK.match(c["url"])) and spec["commit"] in c["url"] for c in cits]
            gh = [github_ok(c["url"], gh_cache) for c in cits] if args.verify_github else []
            row = {
                "id": q["id"],
                "question": q["q"],
                "answerable": q["answerable"],
                "tags": q["tags"],
                "status": m.get("status"),
                "answer_status": m.get("answer_status"),
                "provider": m.get("provider"),
                "model": m.get("model"),
                "path": (m.get("validation") or {}).get("path"),
                "first_ms": ((m.get("validation") or {}).get("timings") or {}).get("first_token_ms"),
                "answer": text,
                "top5": top5,
                "hit5": any(g in top5 for g in q["gold"]) if q["gold"] else None,
                "facts_ok": facts_ok,
                "abstained": abstained,
                "citations": len(cits),
                "links_valid": sum(1 for c, f in zip(cits, link_fmt) if c["link_valid"] and f),
                "links_github_ok": sum(1 for g in gh if g is True),
                "links_github_unknown": sum(1 for g in gh if g is None),
                "supported": sum(1 for c in cits if c["supported"]),
                "auto_cited": sum(1 for c in cits if c.get("auto")),
                "citation_detail": [
                    {k: c[k] for k in ("evidence_id", "path", "start_line", "end_line", "support", "supported", "link_valid", "auto", "claim")}
                    for c in cits
                ],
                "unmatched_terms": (m.get("retrieval") or {}).get("unmatched_terms"),
                "ms": m.get("duration_ms") or m["_wall_ms"],
            }
            rows.append(row)
            if q["answerable"]:
                verdict = "ok " if (row["facts_ok"] and not abstained) else "BAD"
            else:
                verdict = "ok " if abstained else "BAD"
            first = text.strip().splitlines()[0][:90] if text.strip() else ""
            print(f"{q['id']} {verdict} hit5={row['hit5']!s:5} cites={row['supported']}/{row['citations']} {row['ms']/1000:5.1f}s  {first}")

    ok_rows = [r for r in rows if "error" not in r]
    ans = [r for r in ok_rows if r["answerable"]]
    una = [r for r in ok_rows if not r["answerable"]]
    cited = [r for r in ans]  # support is measured where an answer was expected
    total_cits = sum(r["citations"] for r in ok_rows)
    summary = {
        "provider": args.provider,
        "models": sorted({r["model"] for r in ok_rows if r.get("model")}),
        "commit": rev.get("commit_sha"),
        "questions": len(questions),
        "errors": len(rows) - len(ok_rows),
        "hit_at_5": [sum(1 for r in ans if r["hit5"]), len(ans)],
        "answer_accuracy": [sum(1 for r in ans if r["facts_ok"] and not r["abstained"]), len(ans)],
        "valid_links": [sum(r["links_valid"] for r in ok_rows), total_cits],
        "citation_support": [sum(r["supported"] for r in cited), sum(r["citations"] for r in cited)],
        "missing_evidence": [sum(1 for r in una if r["abstained"]), len(una)],
        "false_abstention": [sum(1 for r in ans if r["abstained"]), len(ans)],
        "median_s": round(statistics.median([r["ms"] for r in ok_rows]) / 1000, 1) if ok_rows else None,
        "p90_s": round(sorted(r["ms"] for r in ok_rows)[int(0.9 * (len(ok_rows) - 1))] / 1000, 1) if ok_rows else None,
        "paths": {k: sum(1 for r in ok_rows if r.get("path") == k) for k in sorted({str(r.get("path")) for r in ok_rows})},
    }
    firsts = [r["first_ms"] for r in ok_rows if r.get("first_ms") is not None]
    summary["first_output_median_s"] = round(statistics.median(firsts) / 1000, 1) if firsts else None
    direct = [r["ms"] for r in ok_rows if r.get("path") == "direct"]
    summary["direct_median_s"] = round(statistics.median(direct) / 1000, 1) if direct else None
    if args.verify_github:
        summary["github_links_ok"] = [sum(r["links_github_ok"] for r in ok_rows), total_cits]
        summary["github_links_unknown"] = sum(r["links_github_unknown"] for r in ok_rows)

    out = HERE / "results"
    out.mkdir(exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    (out / f"{args.provider}-{stamp}.json").write_text(json.dumps({"summary": summary, "rows": rows}, indent=2))

    lines = [
        f"# Campus Connect benchmark · provider `{args.provider}`",
        "",
        f"Run {stamp} UTC against commit `{(rev.get('commit_sha') or '?')[:7]}`; models: {', '.join(summary['models']) or 'n/a'}.",
        "",
        "| Metric | Result | Target |",
        "|---|---|---|",
        f"| Hit@5 (gold file retrieved) | {pct(*summary['hit_at_5'])} | ≥ 85% |",
        f"| Answer accuracy (required facts present) | {pct(*summary['answer_accuracy'])} | — |",
        f"| Valid citation links | {pct(*summary['valid_links'])} | 100% |",
        f"| Citation support (claim found in cited lines) | {pct(*summary['citation_support'])} | ≥ 90% |",
        f"| Missing-evidence handling | {pct(*summary['missing_evidence'])} | ≥ 90% |",
        f"| False abstention on answerable questions | {pct(*summary['false_abstention'])} | low |",
        f"| Median / p90 answer time | {summary['median_s']} s / {summary['p90_s']} s | — |",
        f"| Median time to first output | {fmt_s(summary['first_output_median_s'])} | < 5 s |",
        f"| Exact-value answers from parsed code | {summary['paths'].get('direct', 0)} questions, median {fmt_s(summary['direct_median_s'])} | < 2 s |",
        f"| Answer paths | {', '.join(f'{k} {v}' for k, v in summary['paths'].items())} | — |",
    ]
    if args.verify_github:
        lines.append(f"| Links that load on github.com | {pct(*summary['github_links_ok'])} ({summary['github_links_unknown']} unknown) | 100% |")
    lines += ["", "| id | ok | Hit@5 | support | path | time | answer (first line) |", "|---|---|---|---|---|---|---|"]
    for r in rows:
        if "error" in r:
            lines.append(f"| {r['id']} | error | | | | | {r['error']} |")
            continue
        good = (r["facts_ok"] and not r["abstained"]) if r["answerable"] else r["abstained"]
        first = (r["answer"].strip().splitlines() or [""])[0][:110].replace("|", "\\|")
        lines.append(f"| {r['id']} | {'✓' if good else '✗'} | {'' if r['hit5'] is None else ('✓' if r['hit5'] else '✗')} | {r['supported']}/{r['citations']} | {r.get('path') or ''} | {r['ms']/1000:.1f}s | {first} |")
    (out / f"{args.provider}-latest.md").write_text("\n".join(lines) + "\n")
    print("\n".join(lines[:17]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
