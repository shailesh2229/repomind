# Campus Connect benchmark · provider `local`

Run 20261226-074430 UTC against commit `708d3a0`; models: mlx-community/Qwen2.5-Coder-3B-Instruct-4bit.

| Metric | Result | Target |
|---|---|---|
| Hit@5 (gold file retrieved) | 91.7% (22/24) | ≥ 85% |
| Answer accuracy (required facts present) | 95.8% (23/24) | — |
| Valid citation links | 100.0% (28/28) | 100% |
| Citation support (claim found in cited lines) | 92.6% (25/27) | ≥ 90% |
| Missing-evidence handling | 100.0% (6/6) | ≥ 90% |
| False abstention on answerable questions | 0.0% (0/24) | low |
| Median / p90 answer time | 6.5 s / 12.3 s | — |
| Median time to first output | — | < 5 s |
| Exact-value answers from parsed code | 0 questions, median — | < 2 s |
| Answer paths | None 0 | — |

| id | ok | Hit@5 | support | path | time | answer (first line) |
|---|---|---|---|---|---|---|
| q01 | ✓ | ✓ | 1/1 |  | 4.4s | MAX_DAYS_APART is 14 [E1]. |
| q02 | ✗ | ✓ | 1/1 |  | 6.0s | A lost/found pair needs a score of 0.45 before it is shown as a match [E1]. |
| q03 | ✓ | ✓ | 1/1 |  | 3.8s | rankMatches returns 5 matches by default [E1]. |
| q04 | ✓ | ✓ | 1/1 |  | 5.2s | The match score is weighted as follows: |
| q05 | ✓ | ✓ | 0/0 |  | 5.3s | No, a lost item cannot be matched with another lost item. |
| q06 | ✓ | ✓ | 1/1 |  | 6.3s | Passwords are hashed using bcrypt with a salt of 10 [E2]. |
| q07 | ✓ | ✓ | 1/1 |  | 5.1s | Bcrypt uses 10 salt rounds [E6]. |
| q08 | ✓ | ✓ | 4/4 |  | 6.1s | The password rules on the signup form are: [E4] |
| q09 | ✓ | ✓ | 1/1 |  | 2.5s | The name of the session cookie is `cc_session` [E5]. |
| q10 | ✓ | ✓ | 1/1 |  | 4.2s | A login session lasts for 7 days [E3]. |
| q11 | ✓ | ✓ | 1/1 |  | 5.1s | The session token is signed using the "HS256" algorithm [E3]. |
| q12 | ✓ | ✓ | 0/1 |  | 5.1s | The maximum size of an uploaded photo is 2 MB [E3]. |
| q13 | ✓ | ✗ | 1/1 |  | 5.7s | The accepted file types for note uploads are `application/pdf`. [E7] |
| q14 | ✓ | ✓ | 1/1 |  | 5.4s | Uploaded files are stored in MongoDB [E3]. |
| q15 | ✓ | ✓ | 0/1 |  | 6.1s | The pages that require a logged-in user in the proxy are: |
| q16 | ✓ | ✓ | 1/1 |  | 10.9s | The chat page checks for new messages every 3 seconds [E7]. |
| q17 | ✓ | ✗ | 1/1 |  | 8.3s | The maximum length of a chat message is 1000 characters [E1]. |
| q18 | ✓ | ✓ | 1/1 |  | 8.2s | Unread messages are counted by querying the `Message` collection for documents where the `conversation` field  |
| q19 | ✓ | ✓ | 0/0 |  | 7.1s | No, the demo admin account cannot delete real users' posts. |
| q20 | ✓ | ✓ | 1/1 |  | 7.7s | An event created by a student gets a status of "pending" [E2]. |
| q21 | ✓ | ✓ | 3/3 |  | 14.5s | Users are told that someone posted a possible match for their item through notifications. When a new found ite |
| q22 | ✓ | ✓ | 1/1 |  | 9.1s | No, an admin cannot ban their own account [E5]. |
| q23 | ✓ | ✓ | 1/1 |  | 8.7s | MAX_DAYS_APART is used to calculate the date closeness by determining the absolute difference in milliseconds  |
| q24 | ✓ | ✓ | 1/1 |  | 11.6s | Yes, the cookie `cc_session` is httpOnly [E8]. |
| q25 | ✓ |  | 0/0 |  | 13.3s | I couldn't find this in the indexed code. |
| q26 | ✓ |  | 0/0 |  | 9.4s | I couldn't find this in the indexed code. |
| q27 | ✓ |  | 1/1 |  | 6.7s | I couldn't find this in the indexed code. I did find `src/lib/models.ts` [E1] which defines models but not Gra |
| q28 | ✓ |  | 0/0 |  | 12.3s | I couldn't find this in the indexed code. |
| q29 | ✓ |  | 0/0 |  | 10.4s | I couldn't find this in the indexed code. |
| q30 | ✓ |  | 0/0 |  | 15.9s | I couldn't find this in the indexed code. |
