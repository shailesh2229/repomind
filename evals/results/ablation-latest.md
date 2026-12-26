# Retrieval ablation · shailesh2229/campus-connect · 22 stand-alone answerable questions

Run 20261226-073423 UTC. A hit means a chunk from the gold file is in the top k. MRR uses the first such chunk.

| Search lists | Hit@5 | Hit@10 | MRR | Median search time | Missed at 5 |
|---|---|---|---|---|---|
| exact only | 9.1% (2/22) | 9.1% (2/22) | 0.091 | 0 ms | q02, q04, q05, q06, q07, q08, q09, q10, q11, q12, q13, q14, q15, q16, q17, q18, q19, q20, q21, q22 |
| keyword (lexical) only | 72.7% (16/22) | 86.4% (19/22) | 0.496 | 4 ms | q07, q12, q13, q14, q17, q22 |
| vector (semantic) only | 100.0% (22/22) | 100.0% (22/22) | 0.698 | 10 ms | none |
| keyword + vector | 90.9% (20/22) | 100.0% (22/22) | 0.680 | 6 ms | q13, q17 |
| hybrid: exact + keyword + vector | 90.9% (20/22) | 100.0% (22/22) | 0.680 | 8 ms | q13, q17 |
