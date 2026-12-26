"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Boxes, ExternalLink, MessageSquare, Network, RotateCw, Search } from "lucide-react";
import { api, sessionCache, type Graph, type Repo } from "@/lib/api";

// ---------------------------------------------------------------- layout

const COL_W = 196;
const GAP = 76;
const ROW_H = 26;
const HEAD = 44;
const PAD = 16;
const PALETTE = ["#5ee6d0", "#a78bfa", "#f5b85c", "#7cb3ff", "#f08aa6", "#9be27a", "#c9cdd6", "#e7a3ff"];
const AUX = /^(tests?|e2e|__tests__|scripts|\.github|docs)(\/|$)|(^|\/)[^/]+\.config\.[cm]?[jt]s$/;

type Node = Graph["nodes"][number] & { group: string; label: string; x: number; y: number; color: string };

function groupOf(path: string) {
  const parts = path.split("/");
  if (parts[0] === "src" && parts.length > 2) return `src/${parts[1]}`;
  if (parts.length > 1) return parts[0];
  return "(root)";
}

function layout(graph: Graph, showAux: boolean) {
  const keep = graph.nodes.filter((n) => showAux || !AUX.test(n.id));
  const ids = new Set(keep.map((n) => n.id));
  const edges = graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target);
  const out = new Map<string, string[]>();
  for (const e of edges) out.set(e.source, [...(out.get(e.source) ?? []), e.target]);

  // depth = longest chain of internal imports below a file (cycles cut)
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const dfs = (id: string): number => {
    if (depth.has(id)) return depth.get(id)!;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const d = Math.max(0, ...(out.get(id) ?? []).map((t) => dfs(t) + 1));
    visiting.delete(id);
    depth.set(id, d);
    return d;
  };
  keep.forEach((n) => dfs(n.id));

  const groups = new Map<string, typeof keep>();
  for (const n of keep) groups.set(groupOf(n.id), [...(groups.get(groupOf(n.id)) ?? []), n]);
  const avg = (g: typeof keep) => g.reduce((s, n) => s + (depth.get(n.id) ?? 0), 0) / g.length;
  // callers on the left, foundations on the right
  const order = [...groups.entries()].sort((a, b) => avg(b[1]) - avg(a[1]) || b[1].length - a[1].length).map(([g]) => g);

  const nodes = new Map<string, Node>();
  order.forEach((g, ci) => {
    const color = PALETTE[ci % PALETTE.length];
    [...groups.get(g)!]
      .sort((a, b) => a.id.localeCompare(b.id))
      .forEach((n, ri) => {
        const label = g === "(root)" ? n.id : n.id.slice(g.length + 1);
        nodes.set(n.id, { ...n, group: g, label, color, x: PAD + ci * (COL_W + GAP), y: HEAD + ri * ROW_H });
      });
  });
  const rows = Math.max(1, ...order.map((g) => groups.get(g)!.length));
  return {
    nodes,
    edges,
    columns: order.map((g, ci) => ({ group: g, x: PAD + ci * (COL_W + GAP), count: groups.get(g)!.length, color: PALETTE[ci % PALETTE.length] })),
    width: PAD * 2 + order.length * COL_W + Math.max(0, order.length - 1) * GAP,
    height: HEAD + rows * ROW_H + PAD,
  };
}

function edgePath(a: Node, b: Node) {
  const y1 = a.y + ROW_H / 2 - 2;
  const y2 = b.y + ROW_H / 2 - 2;
  if (b.x > a.x) {
    const x1 = a.x + COL_W, x2 = b.x;
    const c = Math.max(40, (x2 - x1) / 2);
    return `M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}`;
  }
  if (b.x < a.x) {
    const x1 = a.x, x2 = b.x + COL_W;
    const c = Math.max(40, (x1 - x2) / 2);
    return `M${x1},${y1} C${x1 - c},${y1} ${x2 + c},${y2} ${x2},${y2}`;
  }
  // same column: arc out to the right
  const x = a.x + COL_W;
  const bulge = 24 + Math.min(70, Math.abs(y2 - y1) / 4);
  return `M${x},${y1} C${x + bulge},${y1} ${x + bulge},${y2} ${x},${y2}`;
}

function short(label: string, max = 27) {
  return label.length <= max ? label : "…" + label.slice(label.length - max + 1);
}

// ---------------------------------------------------------------- component

export function ArchitectureMap() {
  const params = useSearchParams();
  const repoParam = params.get("repo");
  const [repo, setRepo] = useState<Repo | null>(null);
  const [graph, setGraph] = useState<Graph | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [showAux, setShowAux] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      setError(null);
      try {
        const key = repoParam && repoParam.includes("/") ? `repo.${repoParam.toLowerCase()}` : "repo.demo";
        let r = sessionCache.get<Repo>(key);
        if (!r?.active_revision) {
          if (repoParam && repoParam.includes("/")) {
            const [o, n] = repoParam.split("/");
            r = await api.lookup(o, n);
          } else {
            const all = await api.repos();
            r = all.find((x) => x.is_demo) ?? all[0];
          }
        }
        if (!r) throw new Error("No repository is available yet. Import one from the dashboard.");
        if (!r.active_revision) throw new Error(`${r.full_name} hasn't finished indexing yet.`);
        if (!live) return;
        setRepo(r);
        const g = await api.graph(r.id);
        if (live) setGraph(g);
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e));
      }
    }, 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [repoParam, attempt]);

  const view = useMemo(() => (graph ? layout(graph, showAux) : null), [graph, showAux]);
  const focus = hover ?? selected;

  const links = useMemo(() => {
    if (!view) return { imports: new Map<string, string[]>(), importers: new Map<string, string[]>() };
    const imports = new Map<string, string[]>();
    const importers = new Map<string, string[]>();
    for (const e of view.edges) {
      imports.set(e.source, [...(imports.get(e.source) ?? []), e.target]);
      importers.set(e.target, [...(importers.get(e.target) ?? []), e.source]);
    }
    return { imports, importers };
  }, [view]);

  const q = query.trim().toLowerCase();
  const matches = useCallback((id: string) => !q || id.toLowerCase().includes(q), [q]);
  const near = useMemo(() => {
    if (!focus) return null;
    return new Set([focus, ...(links.imports.get(focus) ?? []), ...(links.importers.get(focus) ?? [])]);
  }, [focus, links]);

  const sel = selected && view?.nodes.get(selected);
  const repoQs = repo && !repo.is_demo ? `repo=${repo.full_name}&` : "";

  if (error) {
    return (
      <main className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-8">
        <div className="rounded-lg border border-danger/30 bg-danger/10 p-4 text-[13px] text-danger">
          {error}
          <button type="button" onClick={() => setAttempt((a) => a + 1)} className="ml-3 inline-flex items-center gap-1 underline">
            <RotateCw className="h-3.5 w-3.5" /> Try again
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full min-w-0 max-w-[1400px] px-5 py-6 sm:px-8">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-fg-subtle">
            <Network className="h-3 w-3" /> Architecture map
          </p>
          <h1 className="mt-1 truncate text-[20px] font-medium text-fg">{repo ? repo.full_name : <span className="skeleton inline-block h-6 w-56 rounded" />}</h1>
          <p className="mt-1 text-[12.5px] text-fg-muted">
            Built from the import statements parsed at commit{" "}
            <span className="font-mono">{repo?.active_revision?.commit_sha.slice(0, 7) ?? "…"}</span>. Columns are folders; files that
            import more sit further left. Hover or select a file to trace its imports.
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Highlight files"
              aria-label="Highlight files by path"
              className="h-8 w-48 rounded-md border border-line bg-ink-900 pl-7 pr-2 text-[12.5px] text-fg placeholder:text-fg-subtle focus:border-evidence/50 focus:outline-none"
            />
          </label>
          <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-line px-2.5 text-[12px] text-fg-muted">
            <input type="checkbox" checked={showAux} onChange={(e) => setShowAux(e.target.checked)} className="accent-[#5ee6d0]" />
            Tests, scripts and config
          </label>
          <Link
            href={`/workspace${repo && !repo.is_demo ? `?repo=${repo.full_name}` : ""}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-2.5 text-[12px] text-fg-muted hover:text-fg"
          >
            Open workspace
          </Link>
        </div>
      </div>

      <div className="mt-5 grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 overflow-auto rounded-xl border border-line bg-ink-900/40 scrollbar-thin" style={{ maxHeight: "calc(100dvh - 210px)" }}>
          {!view ? (
            <div className="space-y-2 p-6" aria-busy="true" aria-label="Loading the import graph">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="skeleton h-5 rounded" style={{ width: `${40 + ((i * 19) % 50)}%` }} />
              ))}
            </div>
          ) : view.nodes.size === 0 ? (
            <p className="p-6 text-[13px] text-fg-muted">
              No TypeScript or JavaScript imports were found. The map currently covers TS/JS files; other languages appear in the file tree
              and search.
            </p>
          ) : (
            <svg
              width={view.width}
              height={view.height}
              viewBox={`0 0 ${view.width} ${view.height}`}
              role="img"
              aria-label={`Import graph: ${view.nodes.size} files, ${view.edges.length} imports`}
              onMouseLeave={() => setHover(null)}
            >
              {view.columns.map((c) => (
                <g key={c.group}>
                  <text x={c.x} y={22} fill={c.color} fontSize={12} fontFamily="var(--font-mono, monospace)">
                    {c.group}/
                  </text>
                  <text x={c.x + COL_W} y={22} textAnchor="end" fill="#7d8594" fontSize={11}>
                    {c.count}
                  </text>
                </g>
              ))}
              <g fill="none">
                {view.edges.map((e) => {
                  const a = view.nodes.get(e.source)!;
                  const b = view.nodes.get(e.target)!;
                  const outgoing = focus === e.source;
                  const incoming = focus === e.target;
                  const on = outgoing || incoming;
                  return (
                    <path
                      key={`${e.source}>${e.target}`}
                      d={edgePath(a, b)}
                      stroke={outgoing ? "#5ee6d0" : incoming ? "#a78bfa" : "#9aa3b2"}
                      strokeOpacity={focus ? (on ? 0.9 : 0.03) : 0.12}
                      strokeWidth={on ? 1.6 : 1}
                    />
                  );
                })}
              </g>
              {[...view.nodes.values()].map((n) => {
                const dim = (near && !near.has(n.id)) || !matches(n.id);
                const isSel = selected === n.id;
                return (
                  <g
                    key={n.id}
                    transform={`translate(${n.x},${n.y})`}
                    role="button"
                    tabIndex={0}
                    aria-label={`${n.id}: imports ${links.imports.get(n.id)?.length ?? 0}, imported by ${links.importers.get(n.id)?.length ?? 0}`}
                    aria-pressed={isSel}
                    className="cursor-pointer outline-none [&:focus-visible>rect]:stroke-[#5ee6d0]"
                    opacity={dim ? 0.28 : 1}
                    onMouseEnter={() => setHover(n.id)}
                    onClick={() => setSelected((s) => (s === n.id ? null : n.id))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelected((s) => (s === n.id ? null : n.id));
                      }
                    }}
                  >
                    <title>{n.id}</title>
                    <rect
                      width={COL_W}
                      height={ROW_H - 4}
                      rx={5}
                      fill={isSel ? "rgba(94,230,208,0.12)" : "rgba(255,255,255,0.035)"}
                      stroke={isSel ? "#5ee6d0" : focus === n.id ? n.color : "rgba(255,255,255,0.08)"}
                    />
                    <rect width={3} height={ROW_H - 4} rx={1.5} fill={n.color} opacity={0.8} />
                    <text x={10} y={(ROW_H - 4) / 2 + 4} fill="#d6dae2" fontSize={11.5} fontFamily="var(--font-mono, monospace)">
                      {short(n.label, n.imported_by > 0 ? 24 : 27)}
                    </text>
                    {n.imported_by > 0 && (
                      <text x={COL_W - 8} y={(ROW_H - 4) / 2 + 4} textAnchor="end" fill="#7d8594" fontSize={10.5}>
                        {n.imported_by}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          )}
        </div>

        <aside className="min-w-0 rounded-xl border border-line bg-ink-900/40 p-4 text-[12.5px]">
          {sel ? (
            <FileDetail
              node={sel}
              imports={links.imports.get(sel.id) ?? []}
              importers={links.importers.get(sel.id) ?? []}
              onSelect={setSelected}
              repoQs={repoQs}
            />
          ) : (
            <Overview graph={graph} view={view} onSelect={setSelected} />
          )}
        </aside>
      </div>
    </main>
  );
}

function FileDetail({
  node,
  imports,
  importers,
  onSelect,
  repoQs,
}: {
  node: Node;
  imports: string[];
  importers: string[];
  onSelect: (id: string | null) => void;
  repoQs: string;
}) {
  const ask = `What does ${node.id} do, and which parts of the app depend on it?`;
  return (
    <div>
      <button type="button" onClick={() => onSelect(null)} className="text-[11.5px] text-fg-subtle hover:text-fg">
        ← Overview
      </button>
      <p className="mt-2 break-all font-mono text-[12.5px] text-fg">{node.id}</p>
      <p className="mt-1 text-[11.5px] text-fg-subtle">
        {node.language} · {node.lines} lines
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link
          href={`/workspace?${repoQs}path=${encodeURIComponent(node.id)}`}
          className="inline-flex items-center gap-1.5 rounded-md bg-evidence/15 px-2.5 py-1.5 text-[12px] text-evidence hover:bg-evidence/25"
        >
          <ExternalLink className="h-3.5 w-3.5" /> Open source
        </Link>
        <Link
          href={`/workspace?${repoQs}q=${encodeURIComponent(ask)}`}
          className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-[12px] text-fg-muted hover:text-fg"
        >
          <MessageSquare className="h-3.5 w-3.5" /> Ask about it
        </Link>
      </div>
      <FileList title="Imports" icon={<ArrowRight className="h-3 w-3 text-evidence" />} items={imports} onSelect={onSelect} empty="No internal imports." />
      <FileList title="Imported by" icon={<ArrowLeft className="h-3 w-3 text-violet" />} items={importers} onSelect={onSelect} empty="Nothing in the repository imports this file." />
    </div>
  );
}

function FileList({ title, icon, items, onSelect, empty }: { title: string; icon: React.ReactNode; items: string[]; onSelect: (id: string) => void; empty: string }) {
  return (
    <div className="mt-4">
      <p className="flex items-center gap-1.5 text-[11.5px] text-fg-muted">
        {icon} {title} <span className="text-fg-subtle">{items.length}</span>
      </p>
      {items.length === 0 ? (
        <p className="mt-1 text-[11.5px] text-fg-subtle">{empty}</p>
      ) : (
        <ul className="mt-1 max-h-56 space-y-0.5 overflow-y-auto scrollbar-thin">
          {[...items].sort().map((p) => (
            <li key={p}>
              <button type="button" onClick={() => onSelect(p)} className="w-full truncate rounded px-1.5 py-1 text-left font-mono text-[11.5px] text-fg-muted hover:bg-white/[0.05] hover:text-fg" title={p}>
                {p}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Overview({ graph, view, onSelect }: { graph: Graph | null; view: ReturnType<typeof layout> | null; onSelect: (id: string) => void }) {
  if (!graph || !view) return <div className="skeleton h-40 rounded-lg" />;
  const hubs = [...view.nodes.values()].sort((a, b) => b.imported_by - a.imported_by).filter((n) => n.imported_by > 0).slice(0, 8);
  const ext = Object.entries(graph.external).slice(0, 12);
  return (
    <div>
      <p className="text-[11.5px] text-fg-muted">
        <span className="text-fg">{view.nodes.size}</span> files · <span className="text-fg">{view.edges.length}</span> internal imports ·{" "}
        <span className="text-fg">{view.columns.length}</span> folders
      </p>
      <p className="mt-4 text-[11.5px] text-fg-muted">Most imported (core modules)</p>
      <ul className="mt-1 space-y-0.5">
        {hubs.map((n) => (
          <li key={n.id}>
            <button type="button" onClick={() => onSelect(n.id)} className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-white/[0.05]">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: n.color }} />
              <span className="truncate font-mono text-[11.5px] text-fg-muted" title={n.id}>
                {n.id}
              </span>
              <span className="ml-auto shrink-0 tabular-nums text-[11px] text-fg-subtle">{n.imported_by}</span>
            </button>
          </li>
        ))}
      </ul>
      {ext.length > 0 && (
        <>
          <p className="mt-4 flex items-center gap-1 text-[11.5px] text-fg-muted">
            <Boxes className="h-3 w-3" /> External packages
          </p>
          <div className="mt-1 flex flex-wrap gap-1">
            {ext.map(([p, n]) => (
              <span key={p} className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10.5px] text-fg-muted" title={`${n} imports`}>
                {p}
              </span>
            ))}
          </div>
        </>
      )}
      <p className="mt-4 flex items-center gap-3 text-[11px] text-fg-subtle">
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-4 bg-evidence" /> imports
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-4 bg-violet" /> imported by
        </span>
      </p>
    </div>
  );
}
