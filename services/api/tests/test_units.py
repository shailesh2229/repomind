"""Unit tests that need no database, network or model."""

from app.answer.citations import auto_cite, check, split_claims, support, tidy
from app.filters import classify, summarize_skipped
from app.github import GitHubError, blob_url, parse_repo
from app.parsing import parse_file, search_text_for, split_identifier
from app.search import Hit, code_tokens, file_mentions, lexical_terms

import pytest

TS = '''import { a } from "./a";
import b from "b";

/** Days. */
export const MAX_DAYS_APART = 14;

/**
 * Scores two items.
 */
export function scoreMatch(x: number, y: number): number {
  return x + y;
}

export class Box {
  open() { return 1; }
}

describe("scoreMatch", () => {
  it("adds", () => {});
});
'''


def hit(i, content, path="src/m.ts", symbol=None):
    return Hit(i, path, "typescript", symbol, "const", 1, content.count("\n") + 1, content)


# ---------------------------------------------------------------- github


@pytest.mark.parametrize("value,expected", [
    ("shailesh2229/campus-connect", ("shailesh2229", "campus-connect")),
    ("https://github.com/shailesh2229/campus-connect", ("shailesh2229", "campus-connect")),
    ("https://github.com/shailesh2229/campus-connect.git", ("shailesh2229", "campus-connect")),
    ("github.com/a-b/c.d/tree/main/src", ("a-b", "c.d")),
])
def test_parse_repo(value, expected):
    assert parse_repo(value) == expected


def test_parse_repo_rejects_garbage():
    with pytest.raises(GitHubError):
        parse_repo("not a repo url")


def test_blob_url_pins_commit_and_lines():
    url = blob_url("o", "r", "abc123", "src/app/(app)/page.tsx", 3, 9)
    assert url == "https://github.com/o/r/blob/abc123/src/app/%28app%29/page.tsx#L3-L9"
    assert blob_url("o", "r", "abc", "a.ts", 5, 5).endswith("#L5")


# ---------------------------------------------------------------- filters


@pytest.mark.parametrize("path,reason", [
    ("node_modules/x/index.js", "dependency"),
    (".env", "secret"),
    (".env.local", "secret"),
    ("keys/server.pem", "secret"),
    ("dist/app.js", "generated"),
    ("package-lock.json", "generated"),
    ("public/logo.png", "binary"),
    ("data.bin", "unsupported"),
])
def test_classify_skips(path, reason):
    d = classify(path, 100, 200_000)
    assert not d.include and d.reason == reason


def test_classify_includes_source_and_rejects_oversized():
    assert classify("src/lib/x.ts", 100, 200_000).language == "typescript"
    assert classify("src/a.tsx", 100, 200_000).language == "tsx"
    assert classify("src/big.ts", 300_000, 200_000).reason == "oversized"


def test_summarize_collapses_dependency_folders():
    ds = [classify(f"node_modules/p{i}/a.js", 1, 10) for i in range(50)] + [classify(".env", 1, 10)]
    rows = summarize_skipped(ds)
    assert rows[0]["reason"] == "secret"
    assert any(r["path"] == "node_modules/" and r["count"] == 50 for r in rows)


# ---------------------------------------------------------------- parsing


def test_parse_typescript_symbols_and_lines():
    pf = parse_file("src/m.ts", "typescript", TS)
    got = {(c.kind, c.symbol): (c.start_line, c.end_line) for c in pf.chunks}
    assert got[("imports", None)] == (1, 2)
    assert got[("const", "MAX_DAYS_APART")] == (4, 5)  # doc comment included
    assert got[("function", "scoreMatch")] == (7, 12)
    assert got[("class", "Box")] == (14, 16)
    assert ("test", "describe: scoreMatch") in got
    assert pf.imports == ["./a", "b"]
    assert {"name": "MAX_DAYS_APART", "kind": "const", "line": 5} in pf.symbols


def test_chunk_content_matches_lines():
    pf = parse_file("src/m.ts", "typescript", TS)
    lines = TS.split("\n")
    for c in pf.chunks:
        assert c.content == "\n".join(lines[c.start_line - 1 : c.end_line])


def test_long_function_is_windowed_with_overlap():
    body = "export function big() {\n" + "\n".join(f"  const v{i} = {i};" for i in range(200)) + "\n}\n"
    chunks = parse_file("big.ts", "typescript", body).chunks
    assert len(chunks) > 2 and all(c.end_line - c.start_line < 80 for c in chunks)
    assert chunks[1].start_line < chunks[0].end_line  # overlap


def test_markdown_splits_on_headings_not_in_code():
    md = "# Title\nintro\n\n## Setup\n```sh\n# not a heading\n```\n## Use\ntext\n"
    syms = [c.symbol for c in parse_file("README.md", "markdown", md).chunks]
    assert syms == ["Title", "Setup", "Use"]


def test_identifier_splitting():
    assert split_identifier("MAX_DAYS_APART") == ["max", "days", "apart"]
    assert split_identifier("scoreMatch") == ["score", "match"]
    assert split_identifier("HTTPServer") == ["http", "server"]
    assert "score match" in search_text_for("a.ts", "scoreMatch", "scoreMatch()")


# ---------------------------------------------------------------- query analysis


def test_code_tokens():
    assert code_tokens("What is the value of MAX_DAYS_APART in matching.ts?") == ["MAX_DAYS_APART"]
    assert code_tokens("where is rankMatches called") == ["rankMatches"]
    assert code_tokens("How are items matched?") == []
    assert code_tokens("explain `notify`") == ["notify"]


def test_file_mentions_and_terms():
    assert file_mentions("value in src/lib/matching.ts?") == ["src/lib/matching.ts"]
    terms = dict(lexical_terms("How are passwords hashed?"))
    assert terms["password"] == 1.0 and terms["hash"] == 1.0 and terms["bcrypt"] == 0.6


# ---------------------------------------------------------------- citations


def test_check_rejects_unknown_ids_and_tidies():
    hits = [hit(1, "export const MAX_DAYS_APART = 14;", symbol="MAX_DAYS_APART")]
    clean, accepted, rejected = check("MAX_DAYS_APART is 14 [E1]. It was added in 2019 [E9].", hits)
    assert "[E9]" not in clean and clean.endswith("2019.")
    assert [r["evidence_id"] for r in rejected] == ["E9"]
    assert accepted[0].evidence_id == "E1" and accepted[0].support == 1.0


def test_support_penalizes_wrong_numbers():
    passage = "src/lib/matching.ts\nMATCH_THRESHOLD\nexport const MATCH_THRESHOLD = 0.2;"
    assert support("The threshold is 0.2 [E1].", passage) >= 0.5
    assert support("The threshold is 0.45 [E1].", passage) < 0.5


def test_support_uses_stems_and_identifier_parts():
    assert support("Passwords are hashed with bcrypt.", "const passwordHash = await bcrypt.hash(pw, 10);") == 1.0


def test_trailing_citations_join_previous_sentence():
    claims = split_claims("Items are scored by overlap.\n[E2] [E3]")
    assert len(claims) == 1 and claims[0].ids == ["E2", "E3"]


def test_tidy():
    assert tidy("Matched by score. [E4], [E5], , ,") == "Matched by score. [E4] [E5]"


def test_auto_cite_only_when_supported():
    hits = [hit(1, "export const MATCH_THRESHOLD = 0.2;", symbol="MATCH_THRESHOLD")]
    text, added = auto_cite("MATCH_THRESHOLD is 0.2. The moon is cheese.", hits)
    assert "[E1]" in text and len(added) == 1 and "cheese." in text


# ---------------------------------------------------------------- abstention + extractive


def test_decisive_missing_only_counts_named_things():
    from app.search import decisive_missing

    assert decisive_missing("How is Redis used for caching?", ["redis"]) == ["redis"]
    assert decisive_missing("Does it send SMS via Twilio?", ["sms", "twilio"]) == ["sms", "twilio"]
    assert decisive_missing("What does calculateRefund return?", ["calculateRefund"]) == ["calculateRefund"]
    # everyday words that happen not to appear in the code are not evidence of absence
    assert decisive_missing("How many bcrypt salt rounds are used?", ["salt"]) == []
    assert decisive_missing("How often does the chat poll?", ["often"]) == []


def test_extractive_value_patterns_stay_on_one_line():
    import re

    from app.answer.providers import _ASSIGN, _PROP

    src = '  set(COOKIE, token, {\n    httpOnly: true,\n    secure: process.env.NODE_ENV === "production",'
    find = lambda n: (re.search(_ASSIGN.format(name=n), src) or re.search(_PROP.format(name=n), src)).group(1)
    assert find("httpOnly") == "true"
    assert re.search(_ASSIGN.format(name="MAX_DAYS_APART"), "export const MAX_DAYS_APART = 14;").group(1) == "14"
    assert re.search(_ASSIGN.format(name="x"), "if (x === 3) {}") is None


def test_support_matches_numbers_the_way_code_writes_them():
    from app.answer.citations import SUPPORTED, support

    poll = "chat-box.tsx\nPOLL_MS\nconst POLL_MS = 3000;"
    q = "How often does the chat page check for new messages?"
    assert support("The chat page checks for new messages every 3 seconds.", poll, q) >= SUPPORTED
    assert support("The chat page checks for new messages every 5 seconds.", poll, q) < SUPPORTED

    age = "session.ts\nMAX_AGE\nconst MAX_AGE = 60 * 60 * 24 * 7; // 7 days"
    q = "How long does a session last?"
    assert support("A session lasts 1 week.", age, q) >= SUPPORTED
    assert support("A session lasts 604800 seconds.", age, q) >= SUPPORTED
    assert support("A session lasts 30 days.", age, q) < SUPPORTED


def test_support_ignores_words_repeated_from_the_question():
    from app.answer.citations import SUPPORTED, support

    photo = "constants.ts\nMAX_PHOTO_BYTES\nexport const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB"
    q = "What is the maximum size of an uploaded photo?"
    assert support("The maximum size of an uploaded photo is 2 MB.", photo, q) >= SUPPORTED
    # ...which makes a wrong value the only thing left to check
    other = "queries.ts\nfindMatches\nexport async function findMatches(item, limit = 5) {}"
    assert support("It uses a threshold of 0.45.", other, "What threshold does it use?") < SUPPORTED


# ---------------------------------------------------------------- fast paths


def _hit(content, path="src/lib/x.ts", start=1, symbol=None):
    from app.search import Hit

    return Hit(1, path, "typescript", symbol, "const", start, start + content.count("\n"), content)


def test_direct_answer_reads_constant_definitions():
    from app.answer.service import direct_answer

    a = direct_answer("What is the value of MAX_DAYS_APART in score.ts?", [_hit("export const MAX_DAYS_APART = 14;", "src/lib/matching.ts", 51)])
    assert a == "`MAX_DAYS_APART` is `14` [E1]. It is defined in `src/lib/matching.ts` on line 51 [E1]."
    a = direct_answer("What value is assigned to MATCH_THRESHOLD?", [_hit("x\nexport const MATCH_THRESHOLD = 0.2;", start=75)])
    assert "`0.2`" in a and "line 76" in a
    a = direct_answer("What is MAX_PHOTO_BYTES?", [_hit("export const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB")])
    assert a.startswith("`MAX_PHOTO_BYTES` is `2 * 1024 * 1024` (2 MB) [E1]")
    assert "`\"cc_session\"`" in direct_answer("What is the value of COOKIE?", [_hit('const COOKIE = "cc_session";')])


def test_direct_answer_leaves_functions_and_non_value_questions_to_the_model():
    from app.answer.service import direct_answer

    assert direct_answer("What is rankMatches?", [_hit("export function rankMatches(item, all, limit = 5) {")]) is None
    assert direct_answer("What is the value of byLength?", [_hit("const byLength = (a, b) => a.length - b.length;")]) is None
    assert direct_answer("What is the value of LIMIT?", [_hit("const LIMIT = computeLimit(env);")]) is None
    assert direct_answer("How is MAX_DAYS_APART used?", [_hit("export const MAX_DAYS_APART = 14;")]) is None


def test_cache_key_ignores_case_spacing_and_punctuation():
    from app.answer.service import cache_key

    assert cache_key(1, "local", "What is X?") == cache_key(1, "local", "  what is   x ")
    assert cache_key(1, "local", "What is X?") != cache_key(2, "local", "What is X?")
    assert cache_key(1, "local", "What is X?") != cache_key(1, "anthropic", "What is X?")


def _hit_at(path, content, start=1, symbol=None, rank="lexical"):
    from app.search import Hit

    return Hit(chunk_id=hash((path, start)) % 10**6, path=path, language="typescript", symbol=symbol, kind="code",
               start_line=start, end_line=start + content.count("\n"), content=content, ranks={rank: 1})


def test_named_value_answer_plain_language():
    from app.answer.service import direct_answer

    hits = [
        _hit_at("src/lib/session.ts", "import x from 'y';\nconst MAX_AGE = 60 * 60 * 24 * 7;\n", start=5),
        _hit_at("src/lib/constants.ts", "export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;\nexport const MAX_NOTE_BYTES = 4 * 1024 * 1024;", start=20),
    ]
    a = direct_answer("How long does a login session last?", hits)
    assert a and "`MAX_AGE`" in a and "7 days" in a and "line 6" in a
    b = direct_answer("What is the maximum size of an uploaded photo?", hits)
    assert b and "`MAX_PHOTO_BYTES`" in b and "2 MB" in b and "line 20" in b


def test_named_value_answer_refuses_weak_or_ambiguous():
    from app.answer.service import direct_answer

    hits = [_hit_at("src/lib/constants.ts", "export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;\nexport const MAX_NOTE_BYTES = 4 * 1024 * 1024;")]
    assert direct_answer("What is the minimum photo size?", hits) is None  # min vs MAX
    assert direct_answer("How is the photo size checked?", hits) is None  # not a lookup question
    assert direct_answer("What is the maximum upload size?", hits) is None  # photo or note: ambiguous
    assert direct_answer("Why is the maximum photo size 2 MB?", hits) is None
