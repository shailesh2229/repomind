"""Citation validation and claim-support scoring.

A citation is *link-valid* when its path exists in the indexed revision and its
line range lies inside the file: then the GitHub URL (pinned to the commit)
resolves. A claim is *supported* when the cited passage contains the claim's
identifiers, numbers and content words. That is a lexical check, not proof,
and the UI labels it that way.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from ..search import STOPWORDS, Hit, _stem
from ..parsing import split_identifier

CITE = re.compile(r"\[(E\d+)(?:\s*[,;]\s*(E\d+))*\]")
CITE_ANY = re.compile(r"\[((?:E\d+\s*[,;]?\s*)+)\]")
_SENT = re.compile(r"(?<=[.!?])\s+(?=[A-Z`*\-\d])|\n+")
WORD = re.compile(r"[A-Za-z_$][A-Za-z0-9_$]*|\d+(?:\.\d+)?")
NUM = re.compile(r"\b\d+(?:\.\d+)?\b")

SUPPORTED = 0.5

_FILLER = {"every", "each", "follows", "following"}
# Units are checked through the number they qualify ("3 seconds" ~ POLL_MS = 3000), not as words.
_UNITS = {_stem(u) for u in """ms millisecond milliseconds second seconds sec secs minute minutes min mins hour hours
day days week weeks byte bytes kb mb gb kilobyte kilobytes megabyte megabytes character characters chars""".split()}


@dataclass
class Claim:
    sentence: str
    ids: list[str]


def tidy(text: str) -> str:
    """Clean up after removed citations: stray commas, empty brackets, doubled spaces."""
    t = re.sub(r"\[\s*\]", "", text)
    t = re.sub(r"(\])\s*,\s*(?=\[)", r"\1 ", t)          # "[E1], [E2]" -> "[E1] [E2]"
    t = re.sub(r"(?:\s*,\s*)+(?=[.\n]|$)", "", t)         # trailing ", , ,"
    t = re.sub(r"(\])\s*(?:,\s*)+", r"\1 ", t)
    t = re.sub(r"[ \t]{2,}", " ", t)
    t = re.sub(r"\s+([.,;:])", r"\1", t)
    return t.strip()


def split_claims(text: str) -> list[Claim]:
    claims: list[Claim] = []
    in_code = False
    for raw in _SENT.split(text):
        s = raw.strip()
        if s.startswith("```"):
            in_code = not in_code
            continue
        if not s or in_code:
            continue
        ids: list[str] = []
        for m in CITE_ANY.finditer(s):
            ids.extend(re.findall(r"E\d+", m.group(1)))
        if not re.search(r"\w", CITE_ANY.sub("", s)):
            # citations placed after the full stop belong to the previous sentence
            if claims:
                claims[-1].ids = list(dict.fromkeys(claims[-1].ids + ids))
            continue
        claims.append(Claim(sentence=s, ids=list(dict.fromkeys(ids))))
    return claims


def _terms(text: str) -> set[str]:
    out: set[str] = set()
    for w in WORD.findall(CITE_ANY.sub(" ", text)):
        lw = w.lower()
        if lw in STOPWORDS or _stem(lw) in STOPWORDS or lw in _FILLER or (len(lw) < 2 and not lw.isdigit()):
            continue
        out.add(_stem(lw))
        out.update(_stem(p) for p in split_identifier(w) if len(p) > 2)
    return out


_PRODUCT = re.compile(r"\b\d+(?:\.\d+)?(?:\s*\*\s*\d+(?:\.\d+)?)+")


def _canon(n: float) -> str:
    return str(int(n)) if float(n).is_integer() else repr(round(n, 6))


def _numbers(text: str, derive: bool = False) -> set[str]:
    """Numbers as written, with digit separators removed. With derive=True (passages) also the
    values of products like `60 * 60 * 24 * 7` and ms -> s, s -> min conversions, so a claim of
    "3 seconds" is matched by `POLL_MS = 3000` and "2 MB" by `2 * 1024 * 1024 // 2 MB`."""
    t = re.sub(r"(?<=\d)[_,](?=\d{3}\b)", "", CITE_ANY.sub(" ", text))
    out = {_canon(float(n)) for n in NUM.findall(t)}
    if derive:
        vals = [float(n) for n in NUM.findall(t)]
        for expr in _PRODUCT.findall(t):
            v = 1.0
            for part in expr.split("*"):
                v *= float(part)
            vals.append(v)
        for v in vals:
            out.add(_canon(v))
            for div in (1000, 60, 3600, 86400, 604800, 1024, 1024 * 1024, 1024 * 1024 * 1024):
                if v >= div and v % div == 0:
                    out.add(_canon(v / div))
    return out


def support(claim: str, passage: str, question: str = "") -> float:
    """Share of the claim's informative terms found in the passage; numbers and identifiers must match.

    Words the claim only repeats from the question ("the maximum photo size is…") say nothing
    either way, so they're left out when the claim has anything else to check.
    """
    terms = _terms(claim)
    if question:
        new = terms - _terms(question)
        if new:
            terms = new
    if any(NUM.fullmatch(t) for t in terms):
        terms = {t for t in terms if t not in _UNITS} or terms
    if not terms:
        return 1.0
    ptext = passage.lower()
    pterms = _terms(passage)
    pnums = _numbers(passage, derive=True)

    def found(t: str) -> bool:
        if NUM.fullmatch(t):
            return _canon(float(t)) in pnums
        return t in pterms or (len(t) > 4 and t in ptext)

    score = sum(1 for t in terms if found(t)) / len(terms)
    # A number in the claim that the passage doesn't contain is a strong signal of an unsupported claim.
    nums = _numbers(claim) - (_numbers(question) if question else set())
    if nums and not nums & pnums:
        score *= 0.5
    return round(min(1.0, score), 3)


def passage_text(h: Hit) -> str:
    """What the reader sees for a citation: file path, line range, symbol and the lines."""
    return f"{h.path}\nlines {h.start_line}-{h.end_line}\n{h.symbol or ''}\n{h.content}"


@dataclass
class CitationCheck:
    evidence_id: str
    hit: Hit | None
    claim: str
    support: float
    valid_id: bool
    auto: bool = False


def check(text: str, hits: list[Hit], question: str = "") -> tuple[str, list[CitationCheck], list[dict]]:
    """Return (clean_text, accepted, rejected). Unknown evidence IDs are stripped from the text."""
    by_id = {f"E{i}": h for i, h in enumerate(hits, start=1)}
    accepted: list[CitationCheck] = []
    rejected: list[dict] = []

    def _fix(m: re.Match) -> str:
        ids = re.findall(r"E\d+", m.group(1))
        keep = [i for i in ids if i in by_id]
        for bad in (i for i in ids if i not in by_id):
            rejected.append({"evidence_id": bad, "reason": "not in retrieved evidence", "claim": None})
        return f"[{', '.join(keep)}]" if keep else ""

    clean = tidy(CITE_ANY.sub(_fix, text))
    for c in split_claims(clean):
        for eid in c.ids:
            h = by_id[eid]
            sc = support(c.sentence, passage_text(h), question)
            accepted.append(CitationCheck(eid, h, c.sentence, sc, True))
    # attach the claim text to rejected ids for display
    for r in rejected:
        for c in split_claims(text):
            if r["evidence_id"] in c.sentence:
                r["claim"] = CITE_ANY.sub("", c.sentence).strip()
                break
    return clean, accepted, rejected


def auto_cite(text: str, hits: list[Hit], question: str = "") -> tuple[str, list[CitationCheck]]:
    """For a model that forgot to cite: attach the best-supporting passage to each uncited sentence."""
    added: list[CitationCheck] = []
    out = text
    for c in split_claims(text):
        if c.ids or len(_terms(c.sentence)) < 2:
            continue
        best = max(((support(c.sentence, passage_text(h), question), i) for i, h in enumerate(hits, start=1)), default=(0, 0))
        if best[0] >= 0.6:
            eid = f"E{best[1]}"
            sentence = c.sentence
            tagged = sentence.rstrip() + f" [{eid}]"
            if sentence[-1:] in ".!?":
                tagged = sentence[:-1] + f" [{eid}]" + sentence[-1]
            out = out.replace(sentence, tagged, 1)
            added.append(CitationCheck(eid, hits[best[1] - 1], c.sentence, best[0], True, auto=True))
    return out, added
