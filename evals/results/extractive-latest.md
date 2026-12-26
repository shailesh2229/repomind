# Campus Connect benchmark · provider `extractive`

Run 20261226-074136 UTC against commit `708d3a0`; models: extractive-v1.

| Metric | Result | Target |
|---|---|---|
| Hit@5 (gold file retrieved) | 91.7% (22/24) | ≥ 85% |
| Answer accuracy (required facts present) | 37.5% (9/24) | — |
| Valid citation links | 100.0% (73/73) | 100% |
| Citation support (claim found in cited lines) | 98.6% (69/70) | ≥ 90% |
| Missing-evidence handling | 83.3% (5/6) | ≥ 90% |
| False abstention on answerable questions | 0.0% (0/24) | low |
| Median / p90 answer time | 0.0 s / 0.1 s | — |
| Median time to first output | None s | < 5 s |
| Exact-value answers from parsed code | 0 questions, median None s | < 2 s |
| Answer paths | None 0 | — |

| id | ok | Hit@5 | support | path | time | answer (first line) |
|---|---|---|---|---|---|---|
| q01 | ✓ | ✓ | 2/2 |  | 0.1s | `MAX_DAYS_APART` is `14` [E1]. It is defined in `src/lib/matching.ts` at line 51 [E1]. |
| q02 | ✗ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q03 | ✗ | ✓ | 3/3 |  | 0.1s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q04 | ✗ | ✓ | 3/3 |  | 0.1s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q05 | ✓ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q06 | ✗ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q07 | ✗ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q08 | ✗ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q09 | ✗ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q10 | ✗ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q11 | ✗ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q12 | ✗ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q13 | ✗ | ✗ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q14 | ✓ | ✓ | 3/3 |  | 0.1s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q15 | ✗ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q16 | ✗ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q17 | ✗ | ✗ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q18 | ✗ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q19 | ✓ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q20 | ✓ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q21 | ✓ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q22 | ✓ | ✓ | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q23 | ✓ | ✓ | 3/3 |  | 0.1s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
| q24 | ✓ | ✓ | 1/2 |  | 0.0s | `httpOnly` is `true` [E1]. It is defined in `src/lib/session.ts` at line 25 [E1]. |
| q25 | ✓ |  | 0/0 |  | 0.0s | I couldn't find this in the indexed code. No indexed file mentions “sms” or “twilio”. |
| q26 | ✓ |  | 0/0 |  | 0.0s | I couldn't find this in the indexed code. No indexed file mentions “payment”. |
| q27 | ✓ |  | 0/0 |  | 0.0s | I couldn't find this in the indexed code. No indexed file mentions “graphql”. |
| q28 | ✓ |  | 0/0 |  | 0.0s | I couldn't find this in the indexed code. No indexed file mentions “redis”. |
| q29 | ✓ |  | 0/0 |  | 0.0s | I couldn't find this in the indexed code. No indexed file mentions “firebase”. |
| q30 | ✗ |  | 3/3 |  | 0.0s | These are the most relevant passages I found; no language model is connected, so this is a list rather than a  |
