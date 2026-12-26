"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AArrowDown,
  AArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileCode2,
  Maximize2,
  Minimize2,
  Search,
  Sparkles,
  WrapText,
  X,
} from "lucide-react";
import { CodeView, type LineRange } from "@/components/code/CodeView";
import { api, type FileContent } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { OpenTarget } from "./types";

interface Props {
  repoId: number;
  repoFullName: string;
  target: OpenTarget | null;
  focusKey: number;
  tabs: string[];
  onOpen: (t: OpenTarget) => void;
  onCloseTab: (path: string) => void;
  onAsk: (q: string) => void;
}

const cache = new Map<string, FileContent>();

function isNarrow() {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches;
}

function readPref<T>(key: "wrap" | "fontSize", fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const v = JSON.parse(localStorage.getItem("repomind.source") ?? "{}")[key];
    return typeof v === typeof fallback ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

export function SourcePanel({ repoId, repoFullName, target, focusKey, tabs, onOpen, onCloseTab, onAsk }: Props) {
  const [file, setFile] = useState<FileContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // phones get wrapped lines and a larger font unless the reader chose otherwise
  const [wrap, setWrap] = useState<boolean>(() => readPref("wrap", isNarrow()));
  const [fontSize, setFontSize] = useState<number>(() => readPref("fontSize", isNarrow() ? 13.5 : 12.5));
  const [full, setFull] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [find, setFind] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const [findCount, setFindCount] = useState(0);
  const [selection, setSelection] = useState<LineRange | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [symbolsOpen, setSymbolsOpen] = useState(false);
  const findRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    localStorage.setItem("repomind.source", JSON.stringify({ wrap, fontSize }));
  }, [wrap, fontSize]);

  const path = target?.path ?? null;
  useEffect(() => {
    if (!path) return;
    const key = `${repoId}:${path}`;
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      setSelection(null);
      setSymbolsOpen(false);
      if (cache.has(key)) {
        setFile(cache.get(key)!);
        setError(null);
      } else {
        setLoading(true);
      }
    });
    if (cache.has(key)) return () => {
      live = false;
    };
    api
      .file(repoId, path)
      .then((f) => {
        cache.set(key, f);
        if (live) {
          setFile(f);
          setError(null);
        }
      })
      .catch((e) => live && setError(e.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [repoId, path]);

  // ⌘F inside the panel opens find; Esc leaves fullscreen
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && file) {
        const inPanel = document.activeElement?.closest("[data-source-panel]") || full;
        if (inPanel) {
          e.preventDefault();
          setFindOpen(true);
          requestAnimationFrame(() => findRef.current?.select());
        }
      } else if (e.key === "Escape" && full) setFull(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [file, full]);

  const flash = (what: string) => {
    setCopied(what);
    setTimeout(() => setCopied(null), 1300);
  };

  const range = selection ?? (target?.from ? { from: target.from, to: target.to ?? target.from } : null);
  const githubUrl = file ? file.url + (range ? `#L${range.from}${range.to !== range.from ? `-L${range.to}` : ""}` : "") : "#";

  const copySelection = useCallback(async () => {
    if (!file || !selection) return;
    const lines = file.content.split("\n").slice(selection.from - 1, selection.to).join("\n");
    const md = `${file.path} L${selection.from}-${selection.to} (${file.commit_sha.slice(0, 7)})\n\`\`\`${file.language === "markdown" ? "md" : "ts"}\n${lines}\n\`\`\`\n${githubUrl}`;
    await navigator.clipboard?.writeText(md).catch(() => {});
    flash("selection");
  }, [file, selection, githubUrl]);

  const onFindCount = useCallback((n: number) => setFindCount(n), []);

  if (!path) return <EmptyState />;

  const shown = file && file.path === path ? file : null;

  return (
    <div data-source-panel className={cn("flex h-full min-h-0 flex-col bg-ink-900", full && "fixed inset-0 z-50")}>
      {/* tabs */}
      {tabs.length > 0 && (
        <div className="flex shrink-0 overflow-x-auto border-b border-line scrollbar-thin" role="tablist" aria-label="Open files">
          {tabs.map((t) => (
            <div
              key={t}
              className={cn(
                "group flex shrink-0 items-center gap-1 border-r border-line pl-3 pr-1 text-[12px]",
                t === path ? "bg-ink-850 text-fg" : "text-fg-subtle hover:text-fg-muted",
              )}
            >
              <button type="button" role="tab" aria-selected={t === path} onClick={() => onOpen({ path: t })} className="flex items-center gap-1.5 py-1.5" title={t}>
                <FileCode2 className="h-3 w-3 opacity-60" />
                {t.split("/").pop()}
              </button>
              <button
                type="button"
                onClick={() => onCloseTab(t)}
                className="rounded p-0.5 opacity-50 hover:bg-white/10 hover:opacity-100"
                aria-label={`Close ${t}`}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line px-3 py-2">
        <p className="mr-auto min-w-0 truncate font-mono text-[12px] text-fg-muted" title={path}>
          {path.split("/").map((seg, i, all) => (
            <span key={i}>
              <span className={i === all.length - 1 ? "text-fg" : ""}>{seg}</span>
              {i < all.length - 1 && <span className="px-0.5 text-fg-subtle">/</span>}
            </span>
          ))}
          {range && <span className="ml-2 text-evidence">L{range.from}{range.to !== range.from ? `–${range.to}` : ""}</span>}
        </p>
        {shown && shown.symbols.length > 0 && (
          <div className="relative">
            <ToolButton label="Symbols" onClick={() => setSymbolsOpen((v) => !v)} active={symbolsOpen}>
              <span className="text-[11px]">Symbols</span>
              <ChevronDown className="h-3 w-3" />
            </ToolButton>
            {symbolsOpen && (
              <div className="absolute right-0 top-8 z-20 max-h-72 w-64 overflow-y-auto rounded-lg border border-line-strong bg-ink-850 p-1 shadow-xl scrollbar-thin">
                {shown.symbols.map((s) => (
                  <div key={`${s.name}-${s.line}`} className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        onOpen({ path, from: s.line, to: s.line });
                        setSymbolsOpen(false);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1.5 text-left text-[12px] hover:bg-white/[0.05]"
                    >
                      <span className="w-12 shrink-0 text-[10px] uppercase text-fg-subtle">{s.kind}</span>
                      <span className="truncate font-mono text-fg">{s.name}</span>
                      <span className="ml-auto text-[10px] text-fg-subtle">{s.line}</span>
                    </button>
                    <button
                      type="button"
                      title={`Explain ${s.name}`}
                      onClick={() => {
                        onAsk(`Explain \`${s.name}\` in \`${path}\` and where it is used.`);
                        setSymbolsOpen(false);
                      }}
                      className="rounded p-1 text-fg-subtle hover:text-evidence"
                      aria-label={`Explain ${s.name}`}
                    >
                      <Sparkles className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <ToolButton label="Find in file (⌘F)" onClick={() => { setFindOpen((v) => !v); requestAnimationFrame(() => findRef.current?.focus()); }} active={findOpen}>
          <Search className="h-3.5 w-3.5" />
        </ToolButton>
        <ToolButton label={wrap ? "Disable word wrap" : "Word wrap"} onClick={() => setWrap((v) => !v)} active={wrap}>
          <WrapText className="h-3.5 w-3.5" />
        </ToolButton>
        <ToolButton label="Smaller text" onClick={() => setFontSize((s) => Math.max(10.5, s - 1))}>
          <AArrowDown className="h-3.5 w-3.5" />
        </ToolButton>
        <ToolButton label="Larger text" onClick={() => setFontSize((s) => Math.min(17, s + 1))}>
          <AArrowUp className="h-3.5 w-3.5" />
        </ToolButton>
        <ToolButton label={full ? "Exit fullscreen (Esc)" : "Fullscreen"} onClick={() => setFull((v) => !v)} active={full}>
          {full ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </ToolButton>
        <ToolButton
          label="Copy file"
          onClick={async () => {
            if (!shown) return;
            await navigator.clipboard?.writeText(shown.content).catch(() => {});
            flash("file");
          }}
        >
          {copied === "file" ? <Check className="h-3.5 w-3.5 text-evidence" /> : <Copy className="h-3.5 w-3.5" />}
        </ToolButton>
        <a
          href={githubUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line px-2 text-[11.5px] text-fg-muted transition-colors hover:border-line-strong hover:text-fg"
          title={`Open on GitHub at commit ${shown?.commit_sha.slice(0, 7) ?? ""}`}
        >
          <ExternalLink className="h-3 w-3" />
          GitHub
        </a>
      </div>

      {findOpen && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-ink-850 px-3 py-1.5">
          <Search className="h-3.5 w-3.5 text-fg-subtle" />
          <label htmlFor="find-in-file" className="sr-only">Find in file</label>
          <input
            id="find-in-file"
            ref={findRef}
            value={find}
            onChange={(e) => {
              setFind(e.target.value);
              setFindIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") setFindIndex((i) => i + (e.shiftKey ? -1 : 1));
              if (e.key === "Escape") setFindOpen(false);
            }}
            placeholder="Find in file"
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-fg placeholder:text-fg-subtle focus:outline-none"
          />
          <span className="text-[11px] tabular-nums text-fg-subtle" aria-live="polite">
            {find ? (findCount ? `${((findIndex % findCount) + findCount) % findCount + 1} of ${findCount} lines` : "No matches") : ""}
          </span>
          <ToolButton label="Previous match" onClick={() => setFindIndex((i) => i - 1)}>
            <ChevronUp className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton label="Next match" onClick={() => setFindIndex((i) => i + 1)}>
            <ChevronDown className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton label="Close find" onClick={() => { setFindOpen(false); setFind(""); }}>
            <X className="h-3.5 w-3.5" />
          </ToolButton>
        </div>
      )}

      {selection && shown && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-violet/[0.08] px-3 py-1.5 text-[12px] text-fg-muted">
          <span>
            Lines {selection.from}–{selection.to} selected
          </span>
          <button type="button" onClick={copySelection} className="inline-flex items-center gap-1 rounded border border-line px-2 py-0.5 hover:text-fg">
            {copied === "selection" ? <Check className="h-3 w-3 text-evidence" /> : <Copy className="h-3 w-3" />} Copy with link
          </button>
          <button
            type="button"
            onClick={() => onAsk(`Explain \`${shown.path}\` lines ${selection.from}-${selection.to}.`)}
            className="inline-flex items-center gap-1 rounded border border-line px-2 py-0.5 hover:text-fg"
          >
            <Sparkles className="h-3 w-3" /> Ask about these lines
          </button>
          <button type="button" onClick={() => setSelection(null)} className="ml-auto text-fg-subtle hover:text-fg" aria-label="Clear selection">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        {error ? (
          <div className="p-6 text-[13px] text-danger">{error}</div>
        ) : !shown ? (
          <div className="space-y-2 p-5" aria-busy={loading}>
            {Array.from({ length: 14 }).map((_, i) => (
              <div key={i} className="skeleton h-3.5 rounded" style={{ width: `${30 + ((i * 37) % 60)}%` }} />
            ))}
          </div>
        ) : (
          <CodeView
            content={shown.content}
            language={shown.language}
            highlight={target?.from ? { from: target.from, to: target.to ?? target.from } : null}
            focusKey={focusKey}
            className="h-full"
            wrap={wrap}
            fontSize={fontSize}
            find={findOpen ? find : ""}
            findIndex={findIndex}
            onFindCount={onFindCount}
            selection={selection}
            onSelect={setSelection}
          />
        )}
      </div>
      <p className="shrink-0 border-t border-line px-3 py-1.5 text-[10.5px] text-fg-subtle">
        {repoFullName} · {shown ? `${shown.lines} lines · ${shown.language} · commit ${shown.commit_sha.slice(0, 7)}` : "loading"} · click a line number to select
      </p>
    </div>
  );
}

function ToolButton({ label, onClick, active, children }: { label: string; onClick: () => void; active?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-fg-subtle transition-colors hover:bg-white/[0.06] hover:text-fg",
        active && "bg-white/[0.06] text-fg",
      )}
    >
      {children}
    </button>
  );
}

function EmptyState() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
      <FileCode2 className="h-8 w-8 text-fg-subtle" />
      <p className="text-[13px] text-fg-muted">Open a file from the tree, or click a citation in an answer.</p>
      <p className="text-[12px] text-fg-subtle">Cited lines are highlighted and linked to GitHub at the exact commit.</p>
    </div>
  );
}
