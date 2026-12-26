"""Split source files into citeable chunks.

TypeScript / TSX / JavaScript go through Tree-sitter so each chunk is a real
declaration (function, class, interface, type, const) with its doc comment.
Markdown splits on headings. Everything else falls back to bounded line windows.
Every chunk keeps exact 1-based start/end lines so citations can point at them.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field

import tree_sitter_javascript as tsj
import tree_sitter_typescript as tst
from tree_sitter import Language, Node, Parser

PARSER_VERSION = "ts-chunker-3"

MAX_CHUNK_LINES = 80
WINDOW = 60
OVERLAP = 10

_LANGS = {
    "typescript": Language(tst.language_typescript()),
    "tsx": Language(tst.language_tsx()),
    "javascript": Language(tsj.language()),
}
_PARSERS: dict[str, Parser] = {}


def _parser(lang: str) -> Parser:
    if lang not in _PARSERS:
        _PARSERS[lang] = Parser(_LANGS[lang])
    return _PARSERS[lang]


@dataclass
class ChunkData:
    start_line: int
    end_line: int
    kind: str
    symbol: str | None
    content: str = ""
    search_text: str = ""
    content_hash: str = ""


@dataclass
class ParsedFile:
    chunks: list[ChunkData]
    status: str = "ok"  # ok|fallback|error
    imports: list[str] = field(default_factory=list)
    symbols: list[dict] = field(default_factory=list)


# ---------------------------------------------------------------- identifiers

_CAMEL = re.compile(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])")
_IDENT = re.compile(r"[A-Za-z_$][A-Za-z0-9_$]*")


def split_identifier(word: str) -> list[str]:
    parts: list[str] = []
    for piece in re.split(r"[_$\-]+", word):
        if piece:
            parts.extend(p.lower() for p in _CAMEL.split(piece) if p)
    return parts


def search_text_for(path: str, symbol: str | None, content: str) -> str:
    """Original words plus their split forms, so `scoreMatch` matches 'score match'."""
    extra: list[str] = []
    seen: set[str] = set()
    for word in _IDENT.findall(f"{path} {symbol or ''} {content}"):
        if word in seen:
            continue
        seen.add(word)
        parts = split_identifier(word)
        if len(parts) > 1:
            extra.append(" ".join(parts))
    path_words = " ".join(re.split(r"[/._\-]+", path))
    return f"{path_words}\n{symbol or ''}\n{content}\n{' '.join(extra)}"


def embed_text(path: str, symbol: str | None, kind: str, content: str) -> str:
    head = f"File: {path}"
    if symbol:
        head += f"\n{kind}: {symbol}"
    return f"{head}\n\n{content}"


# ---------------------------------------------------------------- tree-sitter

_DECL_KIND = {
    "function_declaration": "function",
    "generator_function_declaration": "function",
    "class_declaration": "class",
    "abstract_class_declaration": "class",
    "interface_declaration": "interface",
    "type_alias_declaration": "type",
    "enum_declaration": "enum",
    "lexical_declaration": "const",
    "variable_declaration": "const",
    "module": "namespace",
    "internal_module": "namespace",
}


def _text(node: Node | None) -> str:
    return node.text.decode("utf8", "replace") if node is not None and node.text else ""


def _decl_of(node: Node) -> Node:
    """Unwrap `export` / `export default` to the declaration itself."""
    if node.type == "export_statement":
        decl = node.child_by_field_name("declaration")
        if decl is not None:
            return decl
        for ch in node.named_children:
            if ch.type in _DECL_KIND or ch.type.endswith("function") or ch.type == "class":
                return ch
    return node


def _name_and_kind(node: Node) -> tuple[str | None, str]:
    decl = _decl_of(node)
    t = decl.type
    if t in ("lexical_declaration", "variable_declaration"):
        names = []
        kind = "const"
        for d in decl.named_children:
            if d.type == "variable_declarator":
                names.append(_text(d.child_by_field_name("name")))
                value = d.child_by_field_name("value")
                if value is not None and value.type in ("arrow_function", "function_expression", "function"):
                    kind = "function"
                elif value is not None and value.type in ("class", "class_expression"):
                    kind = "class"
        return (", ".join(n for n in names if n) or None), kind
    if t in _DECL_KIND:
        return (_text(decl.child_by_field_name("name")) or None), _DECL_KIND[t]
    if t in ("function_expression", "arrow_function", "class", "function"):
        return ("default", "function" if t != "class" else "class")
    if node.type == "export_statement":
        return None, "export"
    if t == "expression_statement":
        expr = decl.named_children[0] if decl.named_children else None
        if expr is not None and expr.type == "call_expression":
            callee = _text(expr.child_by_field_name("function"))
            args = expr.child_by_field_name("arguments")
            label = None
            if args is not None and args.named_children and args.named_children[0].type in ("string", "template_string"):
                label = _text(args.named_children[0]).strip("'\"`")
            if callee in ("describe", "it", "test") and label:
                return f"{callee}: {label}"[:200], "test"
            return callee[:120] or None, "block"
        return None, "block"
    return None, "block"


def _module_specifier(node: Node) -> str | None:
    src = node.child_by_field_name("source")
    if src is None:
        for ch in node.named_children:
            if ch.type == "string":
                src = ch
    return _text(src).strip("'\"") if src is not None else None


def _parse_symbols(lang: str, text: str, lines: list[str]) -> ParsedFile:
    tree = _parser(lang).parse(text.encode("utf8"))
    root = tree.root_node
    chunks: list[ChunkData] = []
    imports: list[str] = []
    symbols: list[dict] = []
    import_span: list[int] | None = None
    pending_comment: int | None = None  # start row of a doc comment run

    def add(start_row: int, end_row: int, kind: str, symbol: str | None):
        chunks.append(ChunkData(start_row + 1, end_row + 1, kind, symbol))

    for node in root.named_children:
        if node.type == "comment":
            if pending_comment is None:
                pending_comment = node.start_point.row
            continue
        start_row = pending_comment if pending_comment is not None else node.start_point.row
        pending_comment = None
        end_row = node.end_point.row

        if node.type == "import_statement" or (
            node.type == "export_statement" and node.child_by_field_name("source") is not None
        ):
            spec = _module_specifier(node)
            if spec:
                imports.append(spec)
            if import_span is None:
                import_span = [start_row, end_row]
            else:
                import_span[1] = end_row
            continue
        if node.type == "expression_statement" and _text(node).strip("'\";") in ("use client", "use server"):
            continue

        name, kind = _name_and_kind(node)
        decl = _decl_of(node)
        if name and kind not in ("block", "test", "export"):
            symbols.append({"name": name, "kind": kind, "line": node.start_point.row + 1})

        size = end_row - start_row + 1
        if size > MAX_CHUNK_LINES and decl.type in ("class_declaration", "abstract_class_declaration"):
            body = decl.child_by_field_name("body")
            members = [m for m in (body.named_children if body else []) if m.type != "comment"]
            if members:
                add(start_row, members[0].start_point.row - 1 if members[0].start_point.row > start_row else start_row, kind, name)
                for m in members:
                    mname = _text(m.child_by_field_name("name")) or None
                    full = f"{name}.{mname}" if name and mname else name
                    if mname:
                        symbols.append({"name": full, "kind": "method", "line": m.start_point.row + 1})
                    _add_windows(chunks, m.start_point.row, m.end_point.row, "method", full)
                continue
        _add_windows(chunks, start_row, end_row, kind, name)

    if import_span is not None:
        chunks.insert(0, ChunkData(import_span[0] + 1, import_span[1] + 1, "imports", None))
    # A leading file comment with nothing after it still deserves a chunk.
    if pending_comment is not None:
        add(pending_comment, len(lines) - 1, "comment", None)

    status = "ok" if not root.has_error else "fallback"
    return ParsedFile(chunks=chunks, status=status, imports=imports, symbols=symbols)


def _add_windows(chunks: list[ChunkData], start_row: int, end_row: int, kind: str, symbol: str | None):
    size = end_row - start_row + 1
    if size <= MAX_CHUNK_LINES:
        chunks.append(ChunkData(start_row + 1, end_row + 1, kind, symbol))
        return
    row = start_row
    while row <= end_row:
        stop = min(row + WINDOW - 1, end_row)
        chunks.append(ChunkData(row + 1, stop + 1, kind, symbol))
        if stop == end_row:
            break
        row = stop + 1 - OVERLAP


# ---------------------------------------------------------------- markdown + windows

_HEADING = re.compile(r"^(#{1,4})\s+(.*)")


def _parse_markdown(lines: list[str]) -> ParsedFile:
    sections: list[tuple[int, int, str | None]] = []
    start, title, in_fence = 0, None, False
    for i, line in enumerate(lines):
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
        m = None if in_fence else _HEADING.match(line)
        if m and i > start:
            sections.append((start, i - 1, title))
            start, title = i, m.group(2).strip()
        elif m:
            title = m.group(2).strip()
    sections.append((start, len(lines) - 1, title))
    chunks: list[ChunkData] = []
    for s, e, t in sections:
        if all(not lines[r].strip() for r in range(s, e + 1)):
            continue
        _add_windows(chunks, s, e, "section", t)
    return ParsedFile(chunks=chunks)


def _parse_windows(lines: list[str]) -> ParsedFile:
    chunks: list[ChunkData] = []
    if lines:
        _add_windows(chunks, 0, len(lines) - 1, "block", None)
    return ParsedFile(chunks=chunks, status="fallback")


# ---------------------------------------------------------------- entry point


def parse_file(path: str, language: str, text: str) -> ParsedFile:
    lines = text.split("\n")
    if lines and lines[-1] == "":
        lines = lines[:-1]
    if not lines:
        return ParsedFile(chunks=[])
    try:
        if language in _LANGS:
            parsed = _parse_symbols(language, text, lines)
            if not parsed.chunks:
                parsed = _parse_windows(lines)
        elif language == "markdown":
            parsed = _parse_markdown(lines)
        else:
            parsed = _parse_windows(lines)
    except Exception:  # never fail an import because one file is odd
        parsed = _parse_windows(lines)
        parsed.status = "error"

    out: list[ChunkData] = []
    for c in parsed.chunks:
        c.start_line = max(1, c.start_line)
        c.end_line = min(len(lines), max(c.end_line, c.start_line))
        body = "\n".join(lines[c.start_line - 1 : c.end_line])
        if not body.strip():
            continue
        c.content = body
        c.search_text = search_text_for(path, c.symbol, body)
        c.content_hash = hashlib.sha256(embed_text(path, c.symbol, c.kind, body).encode()).hexdigest()
        out.append(c)
    parsed.chunks = out
    return parsed
