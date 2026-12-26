"""Retrieval ablation: which search lists earn their place?

Runs every answerable, stand-alone question in campus_connect.json through
hybrid_search with one method at a time and in combination, and reports
Hit@5, Hit@10 and MRR (reciprocal rank of the first chunk from a gold file).
Follow-up questions are skipped because their meaning depends on the earlier turn.

This calls the search code directly (no LLM, no HTTP), so run it from
services/api with the venv:

    cd services/api && .venv/bin/python ../../evals/retrieval_ablation.py
"""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "services" / "api"))

from sqlalchemy import select  # noqa: E402

from app.db import init_db, session_scope  # noqa: E402
from app.models import Repository  # noqa: E402
from app.search import hybrid_search  # noqa: E402

CONFIGS: list[tuple[str, tuple[str, ...]]] = [
    ("exact only", ("exact",)),
    ("keyword (lexical) only", ("lexical",)),
    ("vector (semantic) only", ("semantic",)),
    ("keyword + vector", ("lexical", "semantic")),
    ("hybrid: exact + keyword + vector", ("exact", "lexical", "semantic")),
]


def main() -> int:
    spec = json.loads((HERE / "campus_connect.json").read_text())
    owner, name = spec["repo"].split("/")
    qs = [q for q in spec["questions"] if q["answerable"] and q["gold"] and not q.get("followup_of")]
    init_db()
    with session_scope() as s:
        repo = s.scalars(select(Repository).where(Repository.owner == owner, Repository.name == name)).first()
        if repo is None or repo.active_revision_id is None:
            print(f"{spec['repo']} is not indexed; import it first.")
            return 1
        rev_id = repo.active_revision_id
        hybrid_search(s, rev_id, "warm up the embedding model", limit=1)

        results = []
        for label, methods in CONFIGS:
            hit5 = hit10 = 0
            rr = 0.0
            ms = []
            misses = []
            for q in qs:
                t0 = time.perf_counter()
                hits = hybrid_search(s, rev_id, q["q"], limit=10, methods=methods)
                ms.append((time.perf_counter() - t0) * 1000)
                rank = next((i for i, h in enumerate(hits, 1) if h.path in q["gold"]), None)
                hit5 += bool(rank and rank <= 5)
                hit10 += bool(rank)
                rr += 1 / rank if rank else 0
                if not rank or rank > 5:
                    misses.append(q["id"])
            ms.sort()
            results.append({
                "config": label,
                "methods": list(methods),
                "hit_at_5": [hit5, len(qs)],
                "hit_at_10": [hit10, len(qs)],
                "mrr": round(rr / len(qs), 3),
                "median_ms": round(ms[len(ms) // 2], 1),
                "missed_at_5": misses,
            })

    out = HERE / "results"
    out.mkdir(exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    (out / f"ablation-{stamp}.json").write_text(json.dumps({"questions": len(qs), "results": results}, indent=2))
    pct = lambda a, b: f"{100 * a / b:.1f}% ({a}/{b})"  # noqa: E731
    lines = [
        f"# Retrieval ablation · {spec['repo']} · {len(qs)} stand-alone answerable questions",
        "",
        f"Run {stamp} UTC. A hit means a chunk from the gold file is in the top k. MRR uses the first such chunk.",
        "",
        "| Search lists | Hit@5 | Hit@10 | MRR | Median search time | Missed at 5 |",
        "|---|---|---|---|---|---|",
    ]
    for r in results:
        lines.append(
            f"| {r['config']} | {pct(*r['hit_at_5'])} | {pct(*r['hit_at_10'])} | {r['mrr']:.3f} | "
            f"{r['median_ms']:.0f} ms | {', '.join(r['missed_at_5']) or 'none'} |"
        )
    (out / "ablation-latest.md").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
