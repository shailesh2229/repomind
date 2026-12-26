"""Hybrid retrieval: exact symbol + full-text + vector, fused with Reciprocal Rank Fusion.

Each list returns up to `candidates_per_list` chunks from one revision.
RRF score = sum over lists of weight / (k + rank), k = 60. A chunk found by several
methods rises; a chunk found by one strong method still survives. Keyword hits weigh
`settings.lexical_weight` (0.5): at equal weight, common words pulled loosely related
files above the semantic match (see evals/retrieval_ablation.py).
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field

from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from .config import settings
from .embeddings import embed_query
from .parsing import split_identifier

RRF_K = 60

STOPWORDS = set(
    """a an and are as at be by can could do does did for from has have how i if in into is it its me my of on or
    our should so than that the their them then there these this those to was we were what when where which who whom
    why will with would you your about any all also code file files repo repository project explain tell show find
    please used use uses using get gets work works there value set sets defined define""".split()
)

_IDENT = re.compile(r"[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*")
_FILE = re.compile(r"[\w./()\[\]-]+\.(?:tsx?|jsx?|mjs|cjs|md|json|sql|css|py|ya?ml|prisma)\b")


def code_tokens(q: str) -> list[str]:
    """Identifiers that look like code: camelCase, PascalCase, snake/UPPER_CASE, dotted, or in backticks."""
    out: list[str] = []
    ticked = re.findall(r"`([^`]+)`", q)
    for t in ticked:
        out.extend(_IDENT.findall(t))
    for w in _IDENT.findall(q):
        bare = w.split(".")[-1]
        if (
            "_" in bare.strip("_")
            or re.search(r"[a-z][A-Z]", bare)
            or (bare[:1].isupper() and len(bare) > 2 and any(c.islower() for c in bare[1:]) and w not in ("What", "How", "Where", "Which", "Why", "Does", "Is", "Can", "The", "Explain", "Show", "Tell", "Who", "When", "Find", "List", "Summarize", "Give", "Are"))
            or bare.isupper() and len(bare) > 2
        ):
            out.append(bare)
    seen: list[str] = []
    for t in out:
        if t not in seen and t.lower() not in STOPWORDS:
            seen.append(t)
    return seen


def file_mentions(q: str) -> list[str]:
    return list(dict.fromkeys(m.strip("./") for m in _FILE.findall(q)))


def _stem(w: str) -> str:
    for suf in ("ings", "ing", "ies", "es", "s", "ed"):
        if len(w) > len(suf) + 3 and w.endswith(suf):
            return w[: -len(suf)] + ("y" if suf == "ies" else "")
    return w


# Small code-domain thesaurus: words people ask with -> words code is written with.
SYNONYMS = {
    "hash": ["bcrypt", "argon2", "scrypt", "pbkdf2", "digest"],
    "password": ["passwordhash", "bcrypt"],
    "encrypt": ["crypto", "cipher"],
    "login": ["signin", "session", "authenticate"],
    "signup": ["register"],
    "auth": ["session", "login", "middleware"],
    "authent": ["session", "login"],
    "notify": ["notification", "notifications", "email", "mailer"],
    "notifi": ["notify", "notification"],
    "email": ["mail", "mailer", "smtp", "resend", "nodemailer"],
    "databas": ["mongo", "mongoose", "prisma", "postgres", "sql", "db"],
    "db": ["mongo", "mongoose", "prisma", "database"],
    "upload": ["multer", "blob", "cloudinary", "formdata"],
    "photo": ["image", "upload"],
    "test": ["spec", "describe", "expect", "assert"],
    "deploy": ["vercel", "docker", "ci"],
    "rate": ["ratelimit", "throttle"],
    "cooki": ["cookies", "session"],
    "valid": ["zod", "schema", "safeparse"],
    "match": ["score", "rank", "similarity"],
    "search": ["query", "filter", "find"],
    "delet": ["remove", "destroy"],
    "permiss": ["role", "admin", "authorize"],
    "maxim": ["max", "limit"],
    "minim": ["min"],
    "length": ["max", "characters", "chars"],
    "size": ["bytes", "max"],
}

# Phrases whose code vocabulary differs from the words used to ask.
PHRASES = {
    "how long": ["age", "expir", "ttl", "duration", "timeout"],
    "how often": ["interval", "poll", "setinterval"],
    "how many": ["limit", "max", "count"],
}


def lexical_terms(q: str, expand: bool = True) -> list[tuple[str, float]]:
    """(term, weight) pairs. Words from the question weigh 1.0, thesaurus additions 0.6."""
    terms: dict[str, float] = {}
    for word in re.findall(r"[A-Za-z0-9_$]+", q):
        for part in [word.lower(), *split_identifier(word)]:
            if len(part) < 2 or part in STOPWORDS or part.isdigit():
                continue
            t = re.sub(r"[^a-z0-9_]", "", _stem(part))
            if t:
                terms.setdefault(t, 1.0)
    if expand:
        low = q.lower()
        for phrase, extra in PHRASES.items():
            if phrase in low:
                for e in extra:
                    terms.setdefault(e, 0.6)
        for t in list(terms):
            for key, extra in SYNONYMS.items():
                if t.startswith(key):
                    for e in extra:
                        terms.setdefault(e, 0.6)
    return list(terms.items())[:32]


# Words that describe the question rather than the code; never treated as "missing from the repo".
GENERIC = {
    _stem(w)
    for w in """app application apps implement implementation implemented handle handled handles happen happens
    logic feature features system part way thing things describe summary summarize overview purpose main kind
    give list example exactly called call calls each every other new old good best right wrong different same
    much many more most some only just also really actually currently supposed need needs want wants happen
    flow process step steps case cases point time when whenever after before during while user users""".split()
}


# Named technologies and product features. If the question names one and the repository never
# mentions it, the feature isn't there: that's decisive. A missing everyday word ("often",
# "maximum", "weighted") is not, so those never trigger an abstention on their own.
KNOWN_TERMS = set("""
redis memcached kafka rabbitmq sqs celery bullmq cron graphql apollo trpc grpc websocket websockets socketio
twilio sms whatsapp telegram slack discord sendgrid mailgun postmark nodemailer smtp ses push firebase fcm apns onesignal
stripe paypal razorpay braintree payment payments billing checkout invoice invoices subscription subscriptions refund refunds
oauth oauth2 saml sso ldap okta auth0 clerk supabase passkey passkeys webauthn totp 2fa mfa captcha recaptcha
postgres postgresql mysql sqlite dynamodb cassandra elasticsearch algolia meilisearch pinecone prisma drizzle sequelize typeorm
docker kubernetes k8s helm terraform aws gcp azure lambda s3 cloudinary cloudflare netlify heroku
analytics mixpanel segment amplitude sentry datadog posthog i18n localization translation translations
openai anthropic llm gpt claude gemini langchain
""".split())


def decisive_missing(question: str, missing: list[str]) -> list[str]:
    """The missing terms that really mean "not in this repo": named technologies or code identifiers."""
    idents = {t.lower() for t in code_tokens(question)}
    return [m for m in missing if m.lower() in KNOWN_TERMS or _stem(m.lower()) in KNOWN_TERMS or m.lower() in idents]


def unmatched_terms(s: Session, rev_id: int, q: str) -> list[str]:
    """Question words (not code-generic) that appear nowhere in this revision, even via the thesaurus.

    "Does the app send SMS through Twilio?" against a repo without SMS code returns ["sms", "twilio"]:
    a strong signal the answer isn't in the index, whatever the nearest passages look like.
    Words are matched as exact lexemes over a few inflections (not prefixes), so "redis" can't hide
    behind "redirect".
    """
    words: dict[str, set[str]] = {}
    shown: dict[str, str] = {}
    for word in re.findall(r"[A-Za-z0-9_$]+", q):
        for part in [word.lower(), *split_identifier(word)]:
            part = re.sub(r"[^a-z0-9_]", "", part.lower())
            stem = _stem(part)
            if len(part) < 3 or part in STOPWORDS or stem in STOPWORDS or stem in GENERIC or part.isdigit():
                continue
            shown.setdefault(stem, part)
            v = words.setdefault(stem, set())
            v.update({part, stem, stem + "s", stem + "e", stem + "es", stem + "ed", stem + "ing", stem + "er"})
            if stem.endswith("y"):
                v.update({stem[:-1] + "ies", stem[:-1] + "ied"})
    if not words:
        return []
    probes: list[str] = []
    groups: list[tuple[str, list[int]]] = []
    for stem, variants in words.items():
        idx = []
        for v in sorted(variants):
            idx.append(len(probes)); probes.append(v)
        for key, extra in SYNONYMS.items():
            if stem.startswith(key):
                for e in extra:
                    idx.append(len(probes)); probes.append(e + ":*")
        groups.append((stem, idx))
    params = {f"t{i}": p for i, p in enumerate(probes)}
    row = s.execute(
        text(
            "SELECT "
            + ", ".join(f"bool_or(c.tsv @@ to_tsquery('simple', :t{i}))" for i in range(len(probes)))
            + " FROM chunks c WHERE c.revision_id = :rev"
        ),
        {"rev": rev_id, **params},
    ).one()
    missing = [shown[stem] for stem, idx in groups if not any(row[i] for i in idx)]
    # drop parts of compound words already listed ("graph" when "graphql" is missing)
    return [m for m in missing if not any(m != o and m in o for o in missing)]


@dataclass
class Hit:
    chunk_id: int
    path: str
    language: str
    symbol: str | None
    kind: str
    start_line: int
    end_line: int
    content: str
    score: float = 0.0
    ranks: dict[str, int] = field(default_factory=dict)
    raw: dict[str, float] = field(default_factory=dict)

    @property
    def methods(self) -> list[str]:
        return list(self.ranks)

    def to_dict(self) -> dict:
        return {
            "chunk_id": self.chunk_id,
            "path": self.path,
            "language": self.language,
            "symbol": self.symbol,
            "kind": self.kind,
            "start_line": self.start_line,
            "end_line": self.end_line,
            "score": round(self.score, 5),
            "ranks": self.ranks,
            "raw": {k: round(v, 4) for k, v in self.raw.items()},
        }


_COLS = "c.id, c.path, c.language, c.symbol, c.kind, c.start_line, c.end_line, c.content"


def _filters(path_prefix: str | None, language: str | None) -> tuple[str, dict]:
    sql, params = "", {}
    if path_prefix:
        sql += " AND c.path LIKE :prefix"
        params["prefix"] = path_prefix.rstrip("/") + "%"
    if language:
        sql += " AND c.language = :lang"
        params["lang"] = language
    return sql, params


def exact_list(s: Session, rev_id: int, q: str, limit: int, flt: tuple[str, dict]) -> list[tuple[tuple, float]]:
    toks = code_tokens(q)
    files = file_mentions(q)
    if not toks and not files:
        return []
    where, params = flt
    scores: dict[int, tuple[tuple, float]] = {}
    if toks:
        # 3 = symbol defined here, 2 = symbol is a dotted member, 1 = identifier used in body
        rows = s.execute(
            text(
                f"""SELECT {_COLS},
                  CASE WHEN c.symbol = ANY(:toks) OR EXISTS (
                         SELECT 1 FROM unnest(string_to_array(c.symbol, ', ')) n WHERE n = ANY(:toks)) THEN 3
                       WHEN split_part(c.symbol, '.', 2) = ANY(:toks) THEN 2
                       ELSE 1 END AS strength
                FROM chunks c
                WHERE c.revision_id = :rev {where}
                  AND (c.symbol = ANY(:toks) OR split_part(c.symbol, '.', 2) = ANY(:toks)
                       OR EXISTS (SELECT 1 FROM unnest(string_to_array(c.symbol, ', ')) n WHERE n = ANY(:toks))
                       OR c.content ~ :pattern)
                ORDER BY strength DESC, (c.end_line - c.start_line) ASC
                LIMIT :lim"""
            ),
            {"rev": rev_id, "toks": toks, "pattern": r"\m(" + "|".join(re.escape(t) for t in toks) + r")\M",
             "lim": limit * 2, **params},
        ).all()
        for r in rows:
            scores[r[0]] = (tuple(r[:8]), float(r[8]))
    if files:
        rows = s.execute(
            text(
                f"""SELECT {_COLS} FROM chunks c WHERE c.revision_id = :rev {where}
                AND ({' OR '.join(f"c.path = :f{i} OR c.path LIKE :lf{i}" for i in range(len(files)))})
                ORDER BY c.path, c.start_line LIMIT :lim"""
            ),
            {"rev": rev_id, "lim": limit, **params,
             **{f"f{i}": f for i, f in enumerate(files)}, **{f"lf{i}": "%/" + f for i, f in enumerate(files)}},
        ).all()
        for r in rows:
            prev = scores.get(r[0])
            # A file mention plus a symbol hit beats either alone.
            scores[r[0]] = (tuple(r[:8]), (prev[1] if prev else 0) + 1.5)
    ranked = sorted(scores.values(), key=lambda x: -x[1])
    return ranked[:limit]


def lexical_list(s: Session, rev_id: int, q: str, limit: int, flt: tuple[str, dict]) -> list[tuple[tuple, float]]:
    """IDF-weighted term matching over the tsvector (rare words like `bcrypt` count more than `password`)."""
    terms = lexical_terms(q)
    if not terms:
        return []
    where, params = flt
    tq = {f"t{i}": f"{t}:*" for i, (t, _) in enumerate(terms)}
    counts = s.execute(
        text(
            "SELECT count(*), "
            + ", ".join(f"count(*) FILTER (WHERE c.tsv @@ to_tsquery('simple', :t{i}))" for i in range(len(terms)))
            + f" FROM chunks c WHERE c.revision_id = :rev {where}"
        ),
        {"rev": rev_id, **tq, **params},
    ).one()
    total = max(1, counts[0])
    idf = [math.log(1 + (total - df + 0.5) / (df + 0.5)) * w for df, (_, w) in zip(counts[1:], terms)]
    usable = [i for i, df in enumerate(counts[1:]) if df > 0]
    if not usable:
        return []
    score_sql = " + ".join(f"(CASE WHEN c.tsv @@ to_tsquery('simple', :t{i}) THEN {idf[i]:.4f} ELSE 0 END)" for i in usable)
    any_q = " | ".join(tq[f"t{i}"] for i in usable)
    rows = s.execute(
        text(
            f"""SELECT {_COLS}, ({score_sql}) + 0.5 * ts_rank_cd(c.tsv, to_tsquery('simple', :anyq), 1) AS r
            FROM chunks c WHERE c.revision_id = :rev {where} AND c.tsv @@ to_tsquery('simple', :anyq)
            ORDER BY r DESC, (c.end_line - c.start_line) ASC LIMIT :lim"""
        ),
        {"rev": rev_id, "anyq": any_q, "lim": limit, **{k: tq[k] for k in (f"t{i}" for i in usable)}, **params},
    ).all()
    return [(tuple(r[:8]), float(r[8])) for r in rows]


def semantic_list(s: Session, rev_id: int, q: str, limit: int, flt: tuple[str, dict]) -> list[tuple[tuple, float]]:
    vec = embed_query(q)
    where, params = flt
    rows = s.execute(
        text(
            f"""SELECT {_COLS}, 1 - (c.embedding <=> :v) AS sim
            FROM chunks c WHERE c.revision_id = :rev {where} AND c.embedding IS NOT NULL
            ORDER BY c.embedding <=> :v LIMIT :lim"""
        ).bindparams(bindparam("v", type_=_vector_type())),
        {"rev": rev_id, "v": vec, "lim": limit, **params},
    ).all()
    return [(tuple(r[:8]), float(r[8])) for r in rows]


def _vector_type():
    from pgvector.sqlalchemy import Vector

    return Vector(settings.embedding_dim)


def hybrid_search(
    s: Session,
    rev_id: int,
    q: str,
    *,
    limit: int = 10,
    methods: tuple[str, ...] = ("exact", "lexical", "semantic"),
    path_prefix: str | None = None,
    language: str | None = None,
) -> list[Hit]:
    n = settings.candidates_per_list
    flt = _filters(path_prefix, language)
    lists: dict[str, list[tuple[tuple, float]]] = {}
    if "exact" in methods:
        lists["exact"] = exact_list(s, rev_id, q, n, flt)
    if "lexical" in methods:
        lists["lexical"] = lexical_list(s, rev_id, q, n, flt)
    if "semantic" in methods:
        lists["semantic"] = semantic_list(s, rev_id, q, n, flt)

    hits: dict[int, Hit] = {}
    for method, rows in lists.items():
        for rank, (row, raw) in enumerate(rows, start=1):
            cid = row[0]
            h = hits.get(cid)
            if h is None:
                h = hits[cid] = Hit(*row)
            h.ranks[method] = rank
            h.raw[method] = raw
            weight = settings.lexical_weight if method == "lexical" else 1.0
            if method == "exact" and raw >= 3:
                weight = 2.0  # a definition of the named symbol is the strongest signal we have
            h.score += weight / (RRF_K + rank)
    return sorted(hits.values(), key=lambda h: -h.score)[:limit]
