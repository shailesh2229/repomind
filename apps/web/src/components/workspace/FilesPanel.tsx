"use client";

import { useEffect, useMemo, useState, type RefObject } from "react";
import { ChevronRight, EyeOff, FileCode2, FileText, Folder, FolderOpen, Loader2, Search, X } from "lucide-react";
import { api, LANGUAGE_LABEL, type SearchResult, type SkippedRow, type TreeFile } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { OpenTarget } from "./types";

interface Node {
  name: string;
  path: string;
  children?: Node[];
  file?: TreeFile;
}

function buildTree(files: TreeFile[]): Node[] {
  const root: Node = { name: "", path: "", children: [] };
  for (const f of files) {
    const parts = f.path.split("/");
    let cur = root;
    parts.forEach((part, i) => {
      const p = parts.slice(0, i + 1).join("/");
      if (i === parts.length - 1) cur.children!.push({ name: part, path: p, file: f });
      else {
        let next = cur.children!.find((c) => c.children && c.name === part);
        if (!next) {
          next = { name: part, path: p, children: [] };
          cur.children!.push(next);
        }
        cur = next;
      }
    });
  }
  const sort = (n: Node) => {
    n.children?.sort((a, b) => (!!b.children === !!a.children ? a.name.localeCompare(b.name) : a.children ? -1 : 1));
    n.children?.forEach(sort);
  };
  sort(root);
  return root.children!;
}

const METHOD_LABEL = { exact: "exact", lexical: "text", semantic: "meaning", expansion: "related" } as const;

interface Props {
  repoId: number;
  files: TreeFile[];
  skipped: SkippedRow[];
  activePath: string | null;
  onOpen: (t: OpenTarget) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  loading?: boolean;
  treeError?: string | null;
  onRetry?: () => void;
}

export function FilesPanel({ repoId, files, skipped, activePath, onOpen, searchRef, loading, treeError, onRetry }: Props) {
  const tree = useMemo(() => buildTree(files), [files]);
  const [open, setOpen] = useState<Set<string>>(() => new Set(["src", "src/lib"]));
  const [query, setQuery] = useState("");
  const [lang, setLang] = useState("");
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasQuery = query.trim().length > 0;
  const shownResults = hasQuery ? results : null;
  const shownError = hasQuery ? error : null;
  const [showSkipped, setShowSkipped] = useState(false);

  const languages = useMemo(() => [...new Set(files.map((f) => f.language))].sort(), [files]);

  // keep the active file's folders expanded (adjusting state when a prop changes, during render)
  const [seenPath, setSeenPath] = useState<string | null>(null);
  if (activePath && activePath !== seenPath) {
    setSeenPath(activePath);
    const parts = activePath.split("/");
    const n = new Set(open);
    for (let i = 1; i < parts.length; i++) n.add(parts.slice(0, i).join("/"));
    setOpen(n);
  }

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let live = true;
    const t = setTimeout(() => {
      setSearching(true);
      api
        .search(repoId, q, { language: lang || undefined, limit: 15 })
        .then((r) => live && (setResults(r.results), setError(null)))
        .catch((e) => live && setError(e.message))
        .finally(() => live && setSearching(false));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, lang, repoId]);

  const toggle = (p: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });

  const renderNode = (n: Node, depth: number): React.ReactNode => {
    if (n.children) {
      const isOpen = open.has(n.path);
      return (
        <li key={n.path}>
          <button
            type="button"
            onClick={() => toggle(n.path)}
            aria-expanded={isOpen}
            className="flex w-full items-center gap-1.5 rounded px-2 py-[3px] text-left text-[12.5px] text-fg-muted hover:bg-white/[0.04] hover:text-fg"
            style={{ paddingLeft: 8 + depth * 12 }}
          >
            <ChevronRight className={cn("h-3 w-3 shrink-0 transition-transform", isOpen && "rotate-90")} />
            {isOpen ? <FolderOpen className="h-3.5 w-3.5 shrink-0 text-fg-subtle" /> : <Folder className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />}
            <span className="truncate">{n.name}</span>
          </button>
          {isOpen && <ul>{n.children.map((c) => renderNode(c, depth + 1))}</ul>}
        </li>
      );
    }
    const active = n.path === activePath;
    const Icon = n.file?.language === "markdown" ? FileText : FileCode2;
    return (
      <li key={n.path}>
        <button
          type="button"
          onClick={() => onOpen({ path: n.path })}
          aria-current={active ? "true" : undefined}
          className={cn(
            "flex w-full items-center gap-1.5 rounded px-2 py-[3px] text-left text-[12.5px] transition-colors",
            active ? "bg-evidence/10 text-fg" : "text-fg-muted hover:bg-white/[0.04] hover:text-fg",
          )}
          style={{ paddingLeft: 23 + depth * 12 }}
          title={`${n.path} · ${n.file?.lines} lines`}
        >
          <Icon className={cn("h-3.5 w-3.5 shrink-0", active ? "text-evidence" : "text-fg-subtle")} />
          <span className="truncate">{n.name}</span>
        </button>
      </li>
    );
  };

  const skippedCount = skipped.reduce((a, s) => a + (s.count || 1), 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 border-b border-line p-3">
        <div className="flex items-center gap-2 rounded-lg border border-line bg-ink-850 px-2.5 transition-colors focus-within:border-evidence/50">
          <Search className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
          <label htmlFor="code-search" className="sr-only">Search code</label>
          <input
            id="code-search"
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQuery("")}
            placeholder="Search code"
            className="h-8 min-w-0 flex-1 bg-transparent text-[12.5px] text-fg placeholder:text-fg-subtle focus:outline-none"
          />
          {searching && hasQuery ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-subtle" />
          ) : query ? (
            <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="text-fg-subtle hover:text-fg">
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="rounded border border-line px-1 text-[10px] text-fg-subtle">⌘K</kbd>
          )}
        </div>
        {query && (
          <div className="flex items-center gap-2">
            <label htmlFor="lang-filter" className="text-[11px] text-fg-subtle">Language</label>
            <select
              id="lang-filter"
              value={lang}
              onChange={(e) => setLang(e.target.value)}
              className="h-6 rounded border border-line bg-ink-850 px-1 text-[11px] text-fg-muted"
            >
              <option value="">All</option>
              {languages.map((l) => (
                <option key={l} value={l}>
                  {LANGUAGE_LABEL[l] ?? l}
                </option>
              ))}
            </select>
            <span className="ml-auto text-[10.5px] text-fg-subtle" title="Exact symbol + full-text + vector search, fused with reciprocal rank fusion">
              hybrid · RRF
            </span>
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2 scrollbar-thin">
        {query ? (
          shownError ? (
            <p className="p-3 text-[12px] text-danger">{shownError}</p>
          ) : shownResults && shownResults.length === 0 ? (
            <p className="p-3 text-[12px] text-fg-subtle">No matches in the indexed code.</p>
          ) : (
            <ul className="space-y-1" aria-label="Search results">
              {(shownResults ?? []).map((r) => (
                <li key={r.chunk_id}>
                  <button
                    type="button"
                    onClick={() => onOpen({ path: r.path, from: r.start_line, to: r.end_line, key: `s-${r.chunk_id}` })}
                    className="w-full rounded-md border border-transparent px-2 py-1.5 text-left transition-colors hover:border-line hover:bg-white/[0.03]"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-mono text-[12px] text-fg">{r.symbol ?? r.path.split("/").pop()}</span>
                      <span className="ml-auto flex shrink-0 gap-0.5">
                        {(Object.keys(r.ranks) as (keyof typeof METHOD_LABEL)[]).map((m) => (
                          <span
                            key={m}
                            className={cn(
                              "rounded px-1 text-[9.5px]",
                              m === "exact" ? "bg-evidence/15 text-evidence" : m === "semantic" ? "bg-violet/15 text-violet" : "bg-white/[0.06] text-fg-muted",
                            )}
                            title={`${METHOD_LABEL[m]} rank #${r.ranks[m]}`}
                          >
                            {METHOD_LABEL[m]}
                          </span>
                        ))}
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-fg-subtle">
                      {r.path}:{r.start_line}–{r.end_line}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : (
          treeError ? (
            <div className="p-3 text-[12px] text-danger" role="alert">
              <p>Couldn&apos;t load the file tree: {treeError}</p>
              {onRetry && (
                <button type="button" onClick={onRetry} className="mt-2 rounded-md border border-line px-2.5 py-1 text-fg-muted hover:text-fg">
                  Try again
                </button>
              )}
            </div>
          ) : loading && files.length === 0 ? (
            <ul aria-label="Loading files" aria-busy="true" className="space-y-1.5 p-2">
              {[72, 54, 64, 40, 58, 46, 68, 50].map((w, i) => (
                <li key={i} className="skeleton h-4 rounded" style={{ width: `${w}%`, marginLeft: `${(i % 3) * 12}px` }} />
              ))}
            </ul>
          ) : (
            <ul aria-label="Repository files">{tree.map((n) => renderNode(n, 0))}</ul>
          )
        )}
      </div>

      {skipped.length > 0 && !query && (
        <div className="border-t border-line">
          <button
            type="button"
            onClick={() => setShowSkipped((v) => !v)}
            aria-expanded={showSkipped}
            className="flex w-full items-center gap-1.5 px-3 py-2 text-[11.5px] text-fg-subtle hover:text-fg-muted"
          >
            <EyeOff className="h-3 w-3" />
            {skippedCount} paths not indexed
            <ChevronRight className={cn("ml-auto h-3 w-3 transition-transform", showSkipped && "rotate-90")} />
          </button>
          {showSkipped && (
            <ul className="max-h-48 overflow-y-auto px-3 pb-2 scrollbar-thin">
              {skipped.map((s) => (
                <li key={s.path} className="flex items-baseline gap-2 py-0.5 text-[11px]">
                  <span className="truncate font-mono text-fg-muted" title={s.path}>
                    {s.path}
                    {s.count > 1 && <span className="text-fg-subtle"> ({s.count})</span>}
                  </span>
                  <span className={cn("ml-auto shrink-0", s.reason === "secret" ? "text-limit" : "text-fg-subtle")} title={s.detail ?? ""}>
                    {s.reason}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
