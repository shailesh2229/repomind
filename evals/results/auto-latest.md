# Campus Connect benchmark · provider `auto`

Run 20261226-074136 UTC against commit `708d3a0`; models: extractive-v1, mlx-community/Qwen2.5-Coder-3B-Instruct-4bit, parsed-code.

| Metric | Result | Target |
|---|---|---|
| Hit@5 (gold file retrieved) | 91.7% (22/24) | ≥ 85% |
| Answer accuracy (required facts present) | 79.2% (19/24) | — |
| Valid citation links | 100.0% (44/44) | 100% |
| Citation support (claim found in cited lines) | 77.3% (34/44) | ≥ 90% |
| Missing-evidence handling | 100.0% (6/6) | ≥ 90% |
| False abstention on answerable questions | 4.2% (1/24) | low |
| Median / p90 answer time | 8.5 s / 26.3 s | — |
| Median time to first output | 7.4 s | < 5 s |
| Exact-value answers from parsed code | 6 questions, median 0.5 s | < 2 s |
| Answer paths | absent 5, direct 6, extractive 3, model 16 | — |

| id | ok | Hit@5 | support | path | time | answer (first line) |
|---|---|---|---|---|---|---|
| q01 | ✓ | ✓ | 2/2 | direct | 1.3s | `MAX_DAYS_APART` is `14` [E1]. It is defined in `src/lib/matching.ts` on line 51 [E1]. |
| q02 | ✗ | ✓ | 0/1 | model | 9.6s | A lost/found pair needs a score of 0.45 before it is shown as a match [E2]. |
| q03 | ✓ | ✓ | 1/1 | model | 8.8s | rankMatches returns 5 matches by default [E1]. |
| q04 | ✓ | ✓ | 1/1 | model | 9.2s | The match score is weighted as follows: |
| q05 | ✗ | ✓ | 1/1 | model | 9.3s | Yes, a lost item can be matched with another lost item. [E3] mentions that open posts of the other kind, same  |
| q06 | ✓ | ✓ | 2/2 | model | 12.1s | Passwords are hashed with bcrypt [E2]. The `signup` function in `src/app/actions/auth.ts` [E2] uses `bcrypt.ha |
| q07 | ✗ | ✓ | 0/0 | model | 6.9s | I couldn't find this in the indexed code. |
| q08 | ✓ | ✓ | 3/3 | model | 8.2s | The password rules on the signup form are: |
| q09 | ✓ | ✓ | 3/3 | direct | 2.3s | `SESSION_COOKIE` is `COOKIE`, which is `"cc_session"` [E2] [E4]. It is defined in `src/lib/session.ts` on line |
| q10 | ✓ | ✓ | 2/2 | direct | 0.1s | `MAX_AGE` is `60 * 60 * 24 * 7` (604,800 seconds = 7 days) [E1]. It is defined in `src/lib/session.ts` on line |
| q11 | ✓ | ✓ | 1/1 | model | 6.4s | The session token is signed using the HS256 algorithm [E3]. |
| q12 | ✓ | ✓ | 2/2 | direct | 0.3s | `MAX_PHOTO_BYTES` is `2 * 1024 * 1024` (2 MB) [E3]. It is defined in `src/lib/constants.ts` on line 23 [E3]. |
| q13 | ✓ | ✗ | 2/2 | direct | 0.1s | `NOTE_TYPES` is `["application/pdf"]` [E7]. It is defined in `src/lib/constants.ts` on line 26 [E7]. |
| q14 | ✓ | ✓ | 1/1 | model | 8.3s | Uploaded files are stored in MongoDB [E2]. |
| q15 | ✓ | ✓ | 0/1 | model | 10.5s | The pages that require a logged-in user in the proxy are: `/dashboard`, `/lost-found`, `/notes`, `/events`, `/ |
| q16 | ✓ | ✓ | 2/2 | direct | 0.7s | `POLL_MS` is `3000` (3 seconds) [E7]. It is defined in `src/app/(app)/messages/[id]/chat-box.tsx` on line 8 [E |
| q17 | ✗ | ✗ | 2/3 | extractive | 26.3s | Qwen2.5-Coder 3B (local) was too slow to start, so here are the most relevant passages instead of a written an |
| q18 | ✓ | ✓ | 0/1 | model | 26.5s | Unread messages are counted by querying the `Message` collection for documents where the `conversation` field  |
| q19 | ✗ | ✓ | 1/3 | extractive | 27.4s | Qwen2.5-Coder 3B (local) was too slow to start, so here are the most relevant passages instead of a written an |
| q20 | ✓ | ✓ | 1/3 | extractive | 27.2s | Qwen2.5-Coder 3B (local) was too slow to start, so here are the most relevant passages instead of a written an |
| q21 | ✓ | ✓ | 4/4 | model | 22.3s | Users are told that someone posted a possible match for their item through notifications [E4]. When a new post |
| q22 | ✓ | ✓ | 1/2 | model | 12.9s | No, an admin cannot ban their own account [E4]. The `isDemo` field is set to `true` for demo accounts, and ban |
| q23 | ✓ | ✓ | 2/2 | model | 10.3s | `MAX_DAYS_APART` is used to calculate the `dateCloseness` function [E2]. The function calculates the closeness |
| q24 | ✓ | ✓ | 0/1 | model | 13.0s | Yes, the cookie is `httpOnly` [E4]. |
| q25 | ✓ |  | 0/0 | absent | 1.3s | I couldn't find this in the indexed code. No indexed file mentions “sms” or “twilio”. |
| q26 | ✓ |  | 0/0 | absent | 0.1s | I couldn't find this in the indexed code. No indexed file mentions “payment”. |
| q27 | ✓ |  | 0/0 | absent | 0.1s | I couldn't find this in the indexed code. No indexed file mentions “graphql”. |
| q28 | ✓ |  | 0/0 | absent | 0.1s | I couldn't find this in the indexed code. No indexed file mentions “redis”. |
| q29 | ✓ |  | 0/0 | absent | 0.1s | I couldn't find this in the indexed code. No indexed file mentions “firebase”. |
| q30 | ✓ |  | 0/0 | model | 14.1s | I couldn't find this in the indexed code. |
