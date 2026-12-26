"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Boxes,
  Check,
  ChevronDown,
  Clock,
  GitBranch,
  Loader2,
  MessagesSquare,
  Network,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  api,
  formatCost,
  LANGUAGE_LABEL,
  shortSha,
  streamJob,
  timeAgo,
  type Graph,
  type Job,
  type Repo,
  type RepoStats,
  type Usage,
} from "@/lib/api";
import { cn } from "@/lib/utils";

type Filter = "all" | "ready" | "indexing" | "failed";

function repoState(r: Repo): "ready" | "indexing" | "failed" {
  const j = r.latest_job;
  if (j && ["queued", "running"].includes(j.status)) return "indexing";
  if (!r.active_revision && j?.status === "failed") return "failed";
  if (j?.status === "failed") return "failed";
  return r.active_revision ? "ready" : "indexing";
}

export function Dashboard() {
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, u] = await Promise.all([api.repos(), api.usage()]);
      setRepos(r);
      setUsage(u);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  // poll while anything is indexing
  useEffect(() => {
    if (!repos?.some((r) => repoState(r) === "indexing")) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [repos, load]);

  const shown = useMemo(
    () =>
      (repos ?? []).filter(
        (r) => (filter === "all" || repoState(r) === filter) && r.full_name.toLowerCase().includes(query.toLowerCase()),
      ),
    [repos, filter, query],
  );

  const totals = useMemo(() => {
    const ready = (repos ?? []).filter((r) => r.active_revision);
    return {
      repos: repos?.length ?? 0,
      files: ready.reduce((a, r) => a + (r.active_revision?.file_count ?? 0), 0),
      chunks: ready.reduce((a, r) => a + (r.active_revision?.chunk_count ?? 0), 0),
    };
  }, [repos]);

  return (
    <main id="main" className="mx-auto w-full min-w-0 max-w-6xl px-5 pb-24 pt-10 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-medium tracking-tight text-fg">Repositories</h1>
          <p className="mt-1 text-[14px] text-fg-muted">The demo repository plus everything you&apos;ve imported in this browser.</p>
        </div>
        <Link href="/import" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-evidence px-3.5 text-[13px] font-medium text-ink-950">
          <Plus className="h-4 w-4" /> Import repository
        </Link>
      </div>

      <dl className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="Repositories" value={repos ? totals.repos : null} />
        <Kpi label="Files indexed" value={repos ? totals.files.toLocaleString() : null} />
        <Kpi label="Chunks" value={repos ? totals.chunks.toLocaleString() : null} />
        <Kpi label="Answers" value={usage ? usage.answers : null} hint={usage?.avg_duration_ms ? `avg ${(usage.avg_duration_ms / 1000).toFixed(1)} s` : undefined} />
        <Kpi
          label="Model spend"
          value={usage ? formatCost(usage.cost_usd) : null}
          hint={usage ? `${(usage.input_tokens + usage.output_tokens).toLocaleString()} tokens` : undefined}
        />
      </dl>

      <div className="mt-8 flex flex-wrap items-center gap-2">
        <div className="flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-line bg-ink-900 px-3 focus-within:border-evidence/50 sm:max-w-xs">
          <Search className="h-3.5 w-3.5 text-fg-subtle" />
          <label htmlFor="repo-search" className="sr-only">Search repositories</label>
          <input
            id="repo-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search repositories"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-fg placeholder:text-fg-subtle focus:outline-none"
          />
        </div>
        <div className="flex gap-1 rounded-lg border border-line p-0.5" role="group" aria-label="Filter by status">
          {(["all", "ready", "indexing", "failed"] as Filter[]).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn("rounded-md px-2.5 py-1 text-[12px] capitalize", filter === f ? "bg-white/[0.07] text-fg" : "text-fg-subtle hover:text-fg-muted")}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="mt-6 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/[0.06] p-3 text-[13px] text-danger" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={load} className="shrink-0 rounded-md border border-danger/40 px-2 py-0.5 text-[12px] hover:bg-danger/10">
            Try again
          </button>
        </p>
      )}

      <ul className="mt-5 space-y-3">
        {repos === null && !error
          ? Array.from({ length: 2 }).map((_, i) => <li key={i} className="skeleton h-24 rounded-2xl" />)
          : shown.map((r) => (
              <RepoCard key={r.id} repo={r} open={openId === r.id} onToggle={() => setOpenId(openId === r.id ? null : r.id)} onChange={load} />
            ))}
        {repos && shown.length === 0 && (
          <li className="rounded-2xl border border-dashed border-line p-10 text-center text-[13.5px] text-fg-muted">
            No repositories match. <Link href="/import" className="text-evidence hover:underline">Import one</Link>.
          </li>
        )}
      </ul>
    </main>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string | number | null; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-ink-900 p-4">
      <dt className="text-[11.5px] text-fg-subtle">{label}</dt>
      <dd className="mt-1 text-xl font-medium tabular-nums text-fg">
        {value === null ? <span className="skeleton inline-block h-6 w-14 rounded align-middle" aria-label="Loading" /> : value}
      </dd>
      {hint && <p className="mt-0.5 text-[11px] text-fg-subtle">{hint}</p>}
    </div>
  );
}

function RepoCard({ repo, open, onToggle, onChange }: { repo: Repo; open: boolean; onToggle: () => void; onChange: () => void }) {
  const state = repoState(repo);
  const rev = repo.active_revision;
  const job = repo.latest_job;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [liveJob, setLiveJob] = useState<Job | null>(null);
  const [branches, setBranches] = useState<string[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const current = liveJob ?? job;

  useEffect(() => {
    if (!current || !["queued", "running"].includes(current.status)) return;
    return streamJob(current.id, (j) => {
      setLiveJob(j);
      if (["done", "failed", "canceled"].includes(j.status)) onChange();
    });
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      onChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const langs = Object.entries(rev?.languages ?? {});
  const totalLines = langs.reduce((a, [, n]) => a + n, 0);

  return (
    <li className="rounded-2xl border border-line bg-ink-900">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 p-4 sm:p-5">
        <div className="min-w-[min(100%,18rem)] flex-1">
          <div className="flex items-center gap-2">
            <a href={repo.html_url} target="_blank" rel="noreferrer" className="truncate text-[15px] font-medium text-fg hover:underline">
              {repo.full_name}
            </a>
            {repo.is_demo && <span className="rounded-full border border-evidence/30 bg-evidence/10 px-1.5 py-0.5 text-[10px] text-evidence">demo</span>}
            <StatePill state={state} job={current} />
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-fg-muted">
            <span className="inline-flex items-center gap-1">
              <GitBranch className="h-3 w-3" /> {rev?.branch ?? repo.branch}
            </span>
            {rev && (
              <a
                href={`${repo.html_url}/commit/${rev.commit_sha}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono hover:text-fg"
                title={rev.commit_message ?? ""}
              >
                {shortSha(rev.commit_sha)}
              </a>
            )}
            {rev && <span>{rev.file_count} files · {rev.chunk_count} chunks · {rev.line_count.toLocaleString()} lines</span>}
            {rev && (
              <span className="inline-flex items-center gap-1 text-fg-subtle">
                <Clock className="h-3 w-3" /> indexed {timeAgo(rev.published_at)}
              </span>
            )}
          </p>
          {totalLines > 0 && (
            <div className="mt-3 max-w-md">
              <div className="flex h-1.5 overflow-hidden rounded-full bg-white/[0.04]" aria-hidden="true">
                {langs.map(([l, n], i) => (
                  <span key={l} style={{ width: `${(n / totalLines) * 100}%`, opacity: Math.max(0.25, 1 - i * 0.15) }} className="bg-evidence" />
                ))}
              </div>
              <p className="mt-1 text-[11px] text-fg-subtle">
                {langs
                  .slice(0, 4)
                  .map(([l, n]) => `${LANGUAGE_LABEL[l] ?? l} ${Math.round((n / totalLines) * 100)}%`)
                  .join(" · ")}
              </p>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {rev && (
            <Link
              href={`/workspace?repo=${repo.full_name}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-evidence px-3 text-[12.5px] font-medium text-ink-950"
            >
              <MessagesSquare className="h-3.5 w-3.5" /> Ask
            </Link>
          )}
          <button
            type="button"
            disabled={busy || state === "indexing"}
            onClick={() => act(() => api.sync(repo.id).then(setLiveJob))}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-[12.5px] text-fg-muted hover:border-line-strong hover:text-fg disabled:opacity-40"
            title="Fetch the latest commit on this branch and re-index changed files"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", state === "indexing" && "animate-spin")} /> Sync
          </button>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-line px-2.5 text-[12.5px] text-fg-muted hover:border-line-strong hover:text-fg"
          >
            Details <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
          </button>
        </div>
      </div>
      {err && <p className="mx-5 mb-3 text-[12.5px] text-danger">{err}</p>}
      {state === "failed" && current?.error && !open && <p className="mx-5 mb-4 text-[12.5px] text-danger">{current.error}</p>}

      {open && (
        <div className="grid gap-5 border-t border-line p-5 lg:grid-cols-3">
          <div className="space-y-4">
            <div>
              <p className="text-[11px] uppercase tracking-[0.12em] text-fg-subtle">Branch</p>
              <div className="mt-2 flex items-center gap-2">
                <label htmlFor={`branch-${repo.id}`} className="sr-only">Switch branch</label>
                <select
                  id={`branch-${repo.id}`}
                  value={repo.branch}
                  onFocus={() => !branches && api.branches(repo.id).then((b) => setBranches(b.branches)).catch(() => setBranches([repo.branch]))}
                  onChange={(e) => act(() => api.sync(repo.id, e.target.value).then(setLiveJob))}
                  disabled={busy || state === "indexing"}
                  className="h-8 min-w-0 flex-1 rounded-md border border-line bg-ink-850 px-2 text-[12.5px] text-fg"
                >
                  {(branches ?? [repo.branch]).map((b) => (
                    <option key={b} value={b}>
                      {b}
                      {b === repo.default_branch ? " (default)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <p className="mt-1 text-[11px] text-fg-subtle">Switching indexes that branch; the current index keeps serving until it&apos;s ready.</p>
            </div>
            <RepoUsage repoId={repo.id} />
            {repo.owned && (
              <div>
                {confirmDelete ? (
                  <div className="flex items-center gap-2 text-[12.5px]">
                    <span className="text-fg-muted">Delete index and conversations?</span>
                    <button type="button" onClick={() => act(() => api.deleteRepo(repo.id))} className="rounded border border-danger/40 px-2 py-0.5 text-danger hover:bg-danger/10">
                      Delete
                    </button>
                    <button type="button" onClick={() => setConfirmDelete(false)} className="text-fg-subtle hover:text-fg">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirmDelete(true)} className="inline-flex items-center gap-1.5 text-[12.5px] text-fg-subtle hover:text-danger">
                    <Trash2 className="h-3.5 w-3.5" /> Delete repository
                  </button>
                )}
              </div>
            )}
          </div>
          <JobHistory repoId={repo.id} refreshKey={current?.status ?? ""} />
          <DependencyView repoId={repo.id} repoName={repo.full_name} ready={!!rev} />
        </div>
      )}
    </li>
  );
}

function StatePill({ state, job }: { state: "ready" | "indexing" | "failed"; job: Job | null }) {
  if (state === "indexing")
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[10.5px] text-fg-muted">
        <Loader2 className="h-3 w-3 animate-spin text-evidence" />
        {job?.status === "queued" ? "Queued" : `${job?.stage ?? "Indexing"} ${Math.round((job?.progress ?? 0) * 100)}%`}
      </span>
    );
  if (state === "failed")
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-danger/30 bg-danger/10 px-2 py-0.5 text-[10.5px] text-danger">
        <AlertTriangle className="h-3 w-3" /> Failed
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-evidence/30 px-2 py-0.5 text-[10.5px] text-evidence">
      <Check className="h-3 w-3" /> Ready
    </span>
  );
}

function RepoUsage({ repoId }: { repoId: number }) {
  const [stats, setStats] = useState<RepoStats | null>(null);
  useEffect(() => {
    api.stats(repoId).then(setStats).catch(() => {});
  }, [repoId]);
  if (!stats) return <div className="skeleton h-20 rounded-lg" />;
  const embed = stats.usage.filter((u) => u.kind === "embed").reduce((a, u) => a + u.input_tokens, 0);
  const gen = stats.usage.filter((u) => u.kind === "generate");
  const genTokens = gen.reduce((a, u) => a + u.input_tokens + u.output_tokens, 0);
  const cost = stats.usage.reduce((a, u) => a + u.cost_usd, 0);
  return (
    <div className="space-y-3">
      <div>
        <p className="text-[11px] uppercase tracking-[0.12em] text-fg-subtle">Usage</p>
        <dl className="mt-2 grid grid-cols-3 gap-2 text-[12px]">
          <div>
            <dt className="text-fg-subtle">Embedded</dt>
            <dd className="text-fg">{embed.toLocaleString()} tok</dd>
          </div>
          <div>
            <dt className="text-fg-subtle">Generated</dt>
            <dd className="text-fg">{genTokens.toLocaleString()} tok</dd>
          </div>
          <div>
            <dt className="text-fg-subtle">Cost</dt>
            <dd className="text-fg">{formatCost(cost)}</dd>
          </div>
        </dl>
        <p className="mt-1 text-[10.5px] text-fg-subtle">Local embeddings and the local model cost $0; Claude is billed at the configured per-token rates.</p>
      </div>
      {stats.recent_threads.length > 0 && (
        <div>
          <p className="text-[11px] uppercase tracking-[0.12em] text-fg-subtle">Recent conversations</p>
          <ul className="mt-1.5 space-y-1">
            {stats.recent_threads.map((t) => (
              <li key={t.id} className="flex items-baseline gap-2 text-[12px]">
                <MessagesSquare className="h-3 w-3 shrink-0 translate-y-0.5 text-fg-subtle" />
                <span className="truncate text-fg-muted">{t.title}</span>
                <span className="ml-auto shrink-0 text-[10.5px] text-fg-subtle">{timeAgo(t.updated_at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function JobHistory({ repoId, refreshKey }: { repoId: number; refreshKey: string }) {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  useEffect(() => {
    api.jobs(repoId).then(setJobs).catch(() => setJobs([]));
  }, [repoId, refreshKey]);
  return (
    <div>
      <p className="text-[11px] uppercase tracking-[0.12em] text-fg-subtle">Indexing history</p>
      {!jobs ? (
        <div className="skeleton mt-2 h-24 rounded-lg" />
      ) : (
        <ol className="mt-2 max-h-64 space-y-1.5 overflow-y-auto scrollbar-thin">
          {jobs.map((j) => {
            const secs = j.started_at && j.finished_at ? (new Date(j.finished_at).getTime() - new Date(j.started_at).getTime()) / 1000 : null;
            return (
              <li key={j.id} className="rounded-md border border-line px-2.5 py-1.5 text-[11.5px]">
                <div className="flex items-center gap-2">
                  <span className={cn("h-1.5 w-1.5 rounded-full", j.status === "done" ? "bg-evidence" : j.status === "failed" ? "bg-danger" : "bg-limit")} />
                  <span className="text-fg">{j.kind}</span>
                  <span className="font-mono text-fg-muted">{j.branch} · {shortSha(j.commit_sha)}</span>
                  <span className="ml-auto text-fg-subtle">{timeAgo(j.created_at)}</span>
                </div>
                <p className="mt-0.5 text-fg-subtle">
                  {j.status === "failed"
                    ? j.error
                    : j.counts.up_to_date
                      ? "Already up to date"
                      : j.status === "done"
                        ? `${j.counts.files ?? 0} files · ${j.counts.chunks_embedded ?? 0} embedded · ${j.counts.files_reused ?? 0} reused${secs ? ` · ${secs.toFixed(1)} s` : ""}`
                        : `${j.status} · ${j.stage}`}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function DependencyView({ repoId, repoName, ready }: { repoId: number; repoName: string; ready: boolean }) {
  const [graph, setGraph] = useState<Graph | null>(null);
  useEffect(() => {
    if (ready) api.graph(repoId).then(setGraph).catch(() => {});
  }, [repoId, ready]);
  if (!ready) return null;
  if (!graph) return <div className="skeleton h-40 rounded-lg" />;
  const hubs = [...graph.nodes].sort((a, b) => b.imported_by - a.imported_by).filter((n) => n.imported_by > 0).slice(0, 6);
  const max = hubs[0]?.imported_by ?? 1;
  const ext = Object.entries(graph.external).slice(0, 8);
  return (
    <div>
      <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-fg-subtle">
        <Network className="h-3 w-3" /> Dependencies
      </p>
      <p className="mt-1 text-[11px] text-fg-subtle">
        {graph.nodes.length} modules · {graph.edges.length} internal imports ·{" "}
        <Link href={`/architecture?repo=${repoName}`} className="text-evidence hover:underline">
          open map
        </Link>
      </p>
      <p className="mt-3 text-[11.5px] text-fg-muted">Most imported</p>
      <ul className="mt-1 space-y-1">
        {hubs.map((n) => (
          <li key={n.id} className="text-[11.5px]">
            <div className="flex items-center gap-2">
              <span className="truncate font-mono text-fg-muted" title={n.id}>
                {n.id.replace(/^src\//, "")}
              </span>
              <span className="ml-auto shrink-0 tabular-nums text-fg-subtle">{n.imported_by}</span>
            </div>
            <div className="mt-0.5 h-1 rounded-full bg-white/[0.04]">
              <div className="h-1 rounded-full bg-violet/60" style={{ width: `${(n.imported_by / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
      {ext.length > 0 && (
        <>
          <p className="mt-3 flex items-center gap-1 text-[11.5px] text-fg-muted">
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
    </div>
  );
}
