# RepoMind

[![ci](https://github.com/shailesh2229/repomind/actions/workflows/ci.yml/badge.svg)](https://github.com/shailesh2229/repomind/actions/workflows/ci.yml)

Paste a public GitHub repository, ask a question in plain English and get a direct answer with links to the exact lines behind it, pinned to one commit. When the code doesn't answer the question, RepoMind says so instead of guessing.

The demo repository is [Campus Connect](https://github.com/shailesh2229/campus-connect), a full-stack Next.js campus app. Ask *"What is the value of MAX_DAYS_APART?"* and the first sentence is *"`MAX_DAYS_APART` is 14 [E1]"*, where E1 opens [`src/lib/matching.ts#L51`](https://github.com/shailesh2229/campus-connect/blob/708d3a082928b9a4a210f44948987a0b889f1350/src/lib/matching.ts#L51) on GitHub.

**[Open the live demo](https://repomind-puce.vercel.app)**. No sign-up: open Campus Connect and ask a question.

**Status: public beta.** The live demo runs on free hosting, so the first visit after a quiet spell takes a few seconds; see [Limitations](#limitations).

## Run it

You need Python 3.12, Node 20+ and about 2 GB of disk space for models. On first start, the API downloads the embedding model (about 130 MB), starts an embedded Postgres and indexes Campus Connect (about 20 seconds).

```bash
# 1. API: FastAPI + embedded Postgres/pgvector
cd services/api
uv venv --python 3.12 && uv pip install -r requirements.txt   # or: python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --port 8000                    # http://127.0.0.1:8000/api/docs

# 2. Web app
cd apps/web
npm install
npm run dev -- -p 3100                                        # http://localhost:3100
```

### Choosing the answer model

Each answer records which model wrote it. The composer's model menu chooses per question; `auto` picks the first available model in this order:

| Provider | Needs | Notes |
|---|---|---|
| `anthropic` | Anthropic credentials | `claude-opus-5-6` with adaptive thinking, streamed. Effort defaults to `low` (`REPOMIND_ANTHROPIC_EFFORT`). Server-side refusal fallbacks are on. Claude Opus 5.6 requires 30-day data retention on the Anthropic organization. |
| `local` | Apple Silicon | `Qwen2.5-Coder-3B-Instruct-4bit` through MLX. No key and no network, but slow on 8 GB machines. |
| `extractive` | nothing | No model. Answers "what is X" questions from the defining line, otherwise lists the best passages. |

To enable Claude:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

Other settings are in [services/api/.env.example](services/api/.env.example): a managed Postgres URL, a GitHub token (raises GitHub's limit from 60 to 5,000 requests per hour) and CORS origins.

## How it works

```
GitHub ──► Resolve ─► Filter ─► Parse ─► Split ─► Annotate ─► Embed ─► Publish ──► revision (immutable)
            branch→SHA  secrets,   Tree-sitter  functions,   imports,    bge-small   atomic swap of
                        deps,      TS/TSX/JS    classes,     symbols     384-d       the active revision
                        binaries                windows

Question ──► exact identifiers ┐
             full-text (IDF)    ├─► reciprocal rank fusion ─► + short constants used ─► model ─► citation check ─► answer
             vector (pgvector) ┘                              by the top passages               (SSE stream)
```

- **Indexing is incremental.** Files reuse their chunks when the Git blob SHA is unchanged, and embeddings are reused when the text is unchanged. Re-indexing Campus Connect at an older commit reused 76 of 79 files and embedded 6 chunks. Questions keep using the previous revision until the new one is published in a single transaction.
- **Every answer is pinned to a revision.** Citation links are built from stored path and line metadata at that commit (`github.com/{owner}/{repo}/blob/{commit}/{path}#L{from}-L{to}`), never from model output. Old conversations keep pointing at the code they were answered from.
- **Citations are checked.** The model cites passages as `[E1]`, `[E2]`… An ID that wasn't retrieved is removed. Each claim is compared with the lines it cites: identifiers, numbers and stemmed words must appear there. A valid link is not the same as a verified claim, and the Evidence panel shows both. An answer whose citations all fail the check is marked *unverified*.
- **It abstains.** When retrieval is weak, the answer is *"I couldn't find this in the indexed code."* The same happens when the question names a technology or identifier the repository never mentions, for example Redis, Twilio, GraphQL or `calculateRefund`.
- **Fast paths skip the model when it isn't needed.** In `auto`:
  - A question about a value is answered from the parsed definition: *"How long does a login session last?"* → *"`MAX_AGE` is `60 * 60 * 24 * 7` (604,800 seconds = 7 days)"*, linked to `session.ts` L6. The question can name the identifier or describe it in plain words. Every meaningful part of the constant's name has to match the question, and if two constants fit equally well, the model answers instead.
  - A question naming something the repository never mentions (Redis, GraphQL, Twilio) is answered from the index straight away.
  - A repeated first question at the same commit with the same model reuses the stored answer (*Regenerate* always asks again).
  - Each answer shows its path ("parsed code", "index check", "earlier answer") and its retrieval, first-token and generation times.
- **Slow models fall back.** If the local model hasn't produced a token after 25 s (`REPOMIND_LOCAL_FIRST_TOKEN_S`), the answer switches to the extractive passages and says why. A background thread keeps the model loaded between questions.
- **Follow-ups use the conversation.** A short or pronoun-led question ("what threshold does it use?") is searched both on its own and together with the previous question, and the results are fused.

Code map:

| Path | What |
|---|---|
| [services/api/app/indexer.py](services/api/app/indexer.py) | The 7-stage index pipeline; jobs are claimed from Postgres with `FOR UPDATE SKIP LOCKED` |
| [services/api/app/parsing.py](services/api/app/parsing.py) | Tree-sitter chunker; Markdown split by heading |
| [services/api/app/search.py](services/api/app/search.py) | Exact, lexical and semantic lists, fused with RRF; missing-term detection |
| [services/api/app/answer/](services/api/app/answer/) | Prompt, providers, citation validation, streamed runs (stop, resume, regenerate) |
| [services/api/app/routes/](services/api/app/routes/) | REST + SSE API (`/api/v1`), OpenAPI docs at `/api/docs` |
| [apps/web/src/components/workspace/](apps/web/src/components/workspace/) | Files and search, chat, source viewer and Evidence panels |
| [apps/web/src/components/dashboard/](apps/web/src/components/dashboard/) | Repositories, sync, branch switch, job history, usage, dependency view |
| [apps/web/src/components/graph/](apps/web/src/components/graph/) | Architecture map (`/architecture`): files grouped by folder and every internal import, from the parsed source |
| [evals/](evals/) | The 30-question Campus Connect benchmark and the retrieval ablation |

The workspace also has resizable and collapsible panels (⌘B hides the file tree), a keyboard reference (`?`), a source fullscreen mode, word wrap (on by default on phones), citation previews on hover, conversation search, and Markdown export.

## Evaluation

[`evals/campus_connect.json`](evals/campus_connect.json) has 30 questions written by reading Campus Connect at commit `708d3a0`:

- 24 answerable, including 2 follow-ups. Each has the gold files and the facts a correct answer must contain.
- 6 that the code doesn't answer. One is deliberately hard: email exists in the code, but no email is sent when a match is found.

[`evals/run_eval.py`](evals/run_eval.py) asks each question through the running API, the same path the web app uses.

```bash
services/api/.venv/bin/python evals/run_eval.py                          # auto (default); or --provider local / extractive / anthropic
services/api/.venv/bin/python evals/run_eval.py --verify-github          # also loads every cited link on github.com
cd services/api && .venv/bin/python ../../evals/retrieval_ablation.py    # search only, no model
```

Grading: an answer is correct when it contains every required fact and doesn't abstain. For yes/no questions, the first sentence must also say yes or no correctly. This polarity rule was added after a wrong *"Yes, a lost item can be matched with another lost item"* passed because "not" matched inside "another". `--regrade results/<run>.json` re-scores a saved run with the current rules.

Results on an Apple M-series laptop with 8 GB RAM, all scored with the current rules:

| Metric | `auto` (default) | Local Qwen 3B only | Extractive (no model) | Target |
|---|---|---|---|---|
| Hit@5: a gold file in the top 5 passages | 91.7% (22/24) | 91.7% (22/24) | 91.7% (22/24) | ≥ 85% |
| Answer accuracy | 79.2% (19/24) | 95.8% (23/24) | 37.5% (9/24) | — |
| Valid citation links | 100% (44/44) | 100% (28/28) | 100% (73/73) | 100% |
| Links that load on github.com | 100% (44/44) | not checked | 100% (73/73) | 100% |
| Citation support: claim found in the cited lines | 77.3% (34/44) | 92.6% (25/27) | 98.6% (69/70) | ≥ 90% |
| Missing-evidence handling | 100% (6/6) | 100% (6/6) | 83.3% (5/6) | ≥ 90% |
| False abstention | 4.2% (1/24) | 0% (0/24) | 0% (0/24) | low |
| Median / p90 answer time | 8.5 s / 26.3 s | 6.5 s / 12.3 s | < 0.1 s | — |
| Answered without a model | 11 of 30, in 0.1–2.3 s | 0 | all | — |

How to read this:

- **The `auto` run (Dec 26) was measured with the machine swapping heavily** (8.4 of 11 GB swap in use, other apps open). The local model missed its 25 s first-token deadline three times, and those questions fell back to passage lists (q17, q19, q20). Its remaining misses are model errors: 0.45 instead of 0.2 for the match threshold (q02, the "strong match" badge cutoff in `item-card.tsx`), "yes" to matching a lost item with a lost item (q05), and an abstention on the bcrypt salt rounds (q07).
- **The local-only run (Dec 25) had more free memory.** Its accuracy is higher because the model answered everything in time.
- **Low citation support in `auto` comes from the local model citing passages next to the evidence.** The checker flagged these citations, which is its job. The parsed-code answers had 13 of 13 citations supported.
- **Speed for exact lookups.** A review measured 72.9 s for *MAX_DAYS_APART* and 55.2 s for *MATCH_THRESHOLD* before the fast paths. In this run *MAX_DAYS_APART* took 1.3 s, and a separate check of *MATCH_THRESHOLD* took 0.5 s. The first question after an API restart can take 3–5 s while search warms up. The six value questions in the benchmark took 0.1–2.3 s (median 0.5 s), the five "not in this repo" questions 0.1–1.3 s, and a repeated question 0.3 s from the cache.
- **Not met:** the target of first output under 5 s for questions that need the local model. The median was 7.4 s on this machine. A hosted model (the `anthropic` provider) is the intended fix but hasn't been benchmarked, because no credentials were configured.

### Retrieval ablation

[`evals/retrieval_ablation.py`](evals/retrieval_ablation.py) runs the 22 stand-alone answerable questions through search alone, one list at a time and fused:

| Search lists | Hit@5 | Hit@10 | MRR | Median search time |
|---|---|---|---|---|
| exact identifiers only | 9.1% | 9.1% | 0.091 | < 1 ms |
| keyword (full-text) only | 72.7% | 86.4% | 0.496 | 4 ms |
| vector (semantic) only | **100%** | 100% | **0.698** | 10 ms |
| hybrid, equal weights (before) | 90.9% | 90.9% | 0.587 | 9 ms |
| hybrid, keyword weight 0.5 (now) | 90.9% | 100% | 0.680 | 8 ms |

On this repository, vector search alone ranks best. At equal weights, common words such as "note" and "chat" pulled loosely related files above the semantic match. Keyword hits now count half (`REPOMIND_LEXICAL_WEIGHT`), which put every gold file in the top 10. That weight was chosen on these same 22 questions, so it may not carry over to other repositories. Hybrid is kept because exact and keyword search find identifiers and file names that embeddings miss, Of the two questions it still misses at 5, q13 is answered through the constant fast path anyway. q17 was answered correctly from a lower-ranked passage in the local-only run, but it timed out in the `auto` run.

The full per-question tables are in [evals/results/](evals/results/). The extractive provider's low accuracy is expected, because without a model it lists passages instead of writing an answer. The benchmark is small and was written by the same person who tuned retrieval, so treat these numbers as a regression check, not a general claim.

## Tests

```bash
cd services/api && .venv/bin/python -m pytest -q      # 38 unit tests + 10 live API tests (skipped when the API is down)
cd apps/web && npx tsc --noEmit && npm run lint && npm run build
```

The live tests cover access isolation: another visitor id gets 404 on every read, rename, delete, ask, regenerate, feedback, cancel and event stream of a conversation, and 403 when deleting a repository or cancelling an import it didn't create. They also cover the regression where a thread created by a fast client wasn't committed yet. The workspace was also checked in a headless browser: 21 end-to-end flows (ask, cite, open source, stop, regenerate, export, history, missing evidence), plus checks for horizontal overflow at a 390 px phone width. Those scripts are not in the repository yet.

### Docker and CI

[`docker-compose.yml`](docker-compose.yml) starts Postgres with pgvector, the API and the web app (`docker compose up --build`, then http://localhost:3100), and [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs the API tests, lint, type check and build. CI runs on every push. The API image is the one the live demo runs; the web image and the compose file have not been run yet, because Docker wasn't installed on the development machine. Inside Docker there is no local model, so answers come from Claude when `ANTHROPIC_API_KEY` is set and otherwise from the fast paths and the extractive provider.

### Live demo on Vercel

`vercel.json` puts the web app and the API behind one address. The API is a container built from the last stage of `services/api/Dockerfile`, with the embedding model inside the image, and Neon provides Postgres with pgvector. Two settings are needed: `NEXT_PUBLIC_API_URL=/` and `REPOMIND_CORS_ORIGINS=<the site's address>`. A push to `main` deploys both parts. Set `REPOMIND_GITHUB_TOKEN` if imports hit GitHub's limit of 60 requests an hour.

## Limitations

- **Languages:** symbol-aware parsing is TypeScript, TSX and JavaScript only. Other text files are indexed in overlapping line windows and Markdown by heading.
- **Public repositories only.** There is no GitHub sign-in, and visitors are identified by an anonymous browser ID, not accounts.
- **Several copies of the API can share the database.** Each job and answer is locked by the copy working on it, and another copy takes over a job whose copy died. Rate limits are still counted per copy, an answer followed through another copy arrives whole instead of word by word, and a restart marks in-flight answers as failed.
- **The citation check is lexical.** It confirms that the identifiers, numbers and words of a claim appear in the cited lines, not that the claim is logically true.
- **The local model is small and memory-bound.** Qwen 3B sometimes answers a nearby question, for example the 0.45 "strong match" badge cutoff when asked for the 0.2 match threshold. On an 8 GB machine under memory pressure, it often needs more than the 25 s first-token deadline. The Claude path is implemented but hasn't been benchmarked here, because no credentials were configured.
- **The fast paths are narrow on purpose.** Plain-language value lookups only match UPPER_CASE constants with literal values, such as `MAX_AGE = 60 * 60 * 24 * 7`. A value written inline, such as `bcrypt.hash(password, 10)`, still goes to the model.
- **The architecture map covers TS/JS imports** (relative paths and the `@/` and `~/` aliases). It shows files, not functions.
- **The live demo has no language model.** Free hosting has no key for one, so answers there come from the fast paths and the extractive provider, which quotes the code instead of explaining it.

## Stack

Next.js 16, React 19, TypeScript, Tailwind CSS v4 and [React Bits](https://reactbits.dev) animation components (all respect `prefers-reduced-motion`). FastAPI, SQLAlchemy 2, PostgreSQL 16 with pgvector (embedded via pgserver), Tree-sitter, fastembed (`BAAI/bge-small-en-v1.5`), MLX and the Anthropic Python SDK.
