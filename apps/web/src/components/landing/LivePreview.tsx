"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ExternalLink, Loader2, Search, WifiOff } from "lucide-react";
import { CodeView } from "@/components/code/CodeView";
import { api, sessionCache, shortSha, treeFor, type FileContent, type Repo, type SearchResult } from "@/lib/api";
import { cn } from "@/lib/utils";

const QUERIES = ["MAX_DAYS_APART", "how are lost and found items matched", "where is the session cookie created", "notify owner when a match is found"];
const METHOD = { exact: "exact", lexical: "text", semantic: "meaning", expansion: "related" } as const;

/** Real hybrid search against the indexed demo repository: the same endpoint the workspace uses. */
export function LivePreview() {
  const [repo, setRepo] = useState<Repo | null>(null);
  const [offline, setOffline] = useState(false);
  const [q, setQ] = useState(QUERIES[0]);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [active, setActive] = useState<SearchResult | null>(null);
  const [file, setFile] = useState<FileContent | null>(null);
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  useEffect(() => {
    api
      .repos()
      .then((rs) => {
        const demo = rs.find((r) => r.is_demo && r.active_revision);
        if (!demo) return setOffline(true);
        setRepo(demo);
        // Warm the workspace while the visitor reads: its code, the demo repository and its file tree.
        sessionCache.set("repo.demo", demo);
        const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
        const idle = (cb: () => void) => (ric ? ric(cb, { timeout: 3000 }) : setTimeout(cb, 1500));
        idle(() => {
          router.prefetch("/workspace");
          treeFor(demo.id, demo.active_revision!.id).catch(() => {});
        });
      })
      .catch(() => setOffline(true));
  }, [router]);

  useEffect(() => {
    if (!repo || !q.trim()) return;
    let live = true;
    const t = setTimeout(() => {
      setLoading(true);
      api
        .search(repo.id, q.trim(), { limit: 6 })
        .then((r) => {
          if (!live) return;
          setResults(r.results);
          setActive(r.results[0] ?? null);
        })
        .catch(() => live && setOffline(true))
        .finally(() => live && setLoading(false));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [repo, q]);

  useEffect(() => {
    if (!repo || !active) return;
    if (file?.path === active.path) return;
    let live = true;
    api.file(repo.id, active.path).then((f) => live && setFile(f)).catch(() => {});
    return () => {
      live = false;
    };
  }, [repo, active, file?.path]);

  const rev = repo?.active_revision;

  return (
    <div className="overflow-hidden rounded-2xl border border-line-strong bg-ink-900/90 text-left shadow-[0_40px_120px_-40px_rgb(0_0_0/0.9)] backdrop-blur">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <span className="flex gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
        </span>
        <p className="ml-2 min-w-0 truncate font-mono text-[11.5px] text-fg-subtle">
          {repo ? (
            <>
              {repo.full_name} <span className="text-fg-muted">@ {shortSha(rev?.commit_sha)}</span> · {rev?.file_count} files · live index
            </>
          ) : offline ? (
            "live preview"
          ) : (
            "connecting…"
          )}
        </p>
        <span className="ml-auto hidden items-center gap-1.5 text-[11px] text-fg-subtle sm:inline-flex">
          <span className={cn("h-1.5 w-1.5 rounded-full", offline ? "bg-danger" : repo ? "bg-evidence" : "bg-fg-subtle")} />
          {offline ? "API offline" : "Live"}
        </span>
      </div>

      {offline ? (
        <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
          <WifiOff className="h-6 w-6 text-fg-subtle" />
          <p className="text-sm text-fg-muted">The live preview needs the RepoMind API, and it isn&apos;t reachable right now.</p>
          <p className="text-xs text-fg-subtle">Start it with <code className="font-mono">uvicorn app.main:app --port 8000</code> in services/api.</p>
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
          <div className="border-b border-line p-4 md:border-b-0 md:border-r">
            <form onSubmit={(e) => e.preventDefault()} className="flex items-center gap-2 rounded-lg border border-line bg-ink-850 px-3 focus-within:border-evidence/50">
              <Search className="h-3.5 w-3.5 text-fg-subtle" />
              <label htmlFor="live-q" className="sr-only">
                Search the demo repository
              </label>
              <input
                id="live-q"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="h-9 min-w-0 flex-1 bg-transparent text-[13px] text-fg placeholder:text-fg-subtle focus:outline-none"
                placeholder="Search a symbol or an idea"
              />
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-subtle" />}
            </form>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {QUERIES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setQ(s)}
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                    q === s ? "border-evidence/40 text-fg" : "border-line text-fg-subtle hover:text-fg-muted",
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
            <ul className="mt-3 space-y-1" aria-label="Results" aria-live="polite">
              {results.map((r, i) => (
                <li key={r.chunk_id}>
                  <button
                    type="button"
                    onClick={() => setActive(r)}
                    aria-pressed={active?.chunk_id === r.chunk_id}
                    className={cn(
                      "w-full rounded-lg border px-2.5 py-2 text-left transition-colors",
                      active?.chunk_id === r.chunk_id ? "border-evidence/30 bg-evidence/[0.05]" : "border-transparent hover:bg-white/[0.03]",
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10.5px] text-fg-subtle">#{i + 1}</span>
                      <span className="truncate font-mono text-[12px] text-fg">{r.symbol ?? r.path.split("/").pop()}</span>
                      <span className="ml-auto flex shrink-0 gap-0.5">
                        {(Object.keys(r.ranks) as (keyof typeof METHOD)[]).map((m) => (
                          <span
                            key={m}
                            className={cn(
                              "rounded px-1 text-[9.5px]",
                              m === "exact" ? "bg-evidence/15 text-evidence" : m === "semantic" ? "bg-violet/15 text-violet" : "bg-white/[0.06] text-fg-muted",
                            )}
                          >
                            {METHOD[m]}
                          </span>
                        ))}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-fg-subtle">
                      {r.path}:{r.start_line}–{r.end_line}
                    </p>
                  </button>
                </li>
              ))}
              {!loading && repo && results.length === 0 && <li className="px-2 py-4 text-[12px] text-fg-subtle">No matches.</li>}
            </ul>
          </div>
          <div className="flex min-h-[340px] flex-col">
            <div className="flex items-center gap-2 border-b border-line px-4 py-2">
              <p className="min-w-0 truncate font-mono text-[11.5px] text-fg-muted">
                {active ? `${active.path} · L${active.start_line}–${active.end_line}` : "…"}
              </p>
              {active && (
                <a href={active.url} target="_blank" rel="noreferrer" className="ml-auto inline-flex shrink-0 items-center gap-1 text-[11px] text-fg-subtle hover:text-fg">
                  GitHub <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            {file && active && file.path === active.path ? (
              <CodeView
                content={file.content}
                language={file.language}
                highlight={{ from: active.start_line, to: active.end_line }}
                focusKey={active.chunk_id}
                className="h-[300px] md:h-[340px]"
                fontSize={12}
              />
            ) : (
              <div className="space-y-2 p-4">
                {Array.from({ length: 9 }).map((_, i) => (
                  <div key={i} className="skeleton h-3 rounded" style={{ width: `${35 + ((i * 29) % 55)}%` }} />
                ))}
              </div>
            )}
            <div className="mt-auto flex items-center justify-between border-t border-line px-4 py-2.5">
              <p className="text-[11px] text-fg-subtle">Exact + full-text + vector search, fused by rank</p>
              <Link
                href={`/workspace?q=${encodeURIComponent(/\s/.test(q) ? q : `What is ${q}?`)}`}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-evidence hover:underline"
              >
                Ask about this <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
