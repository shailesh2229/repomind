"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  MessagesSquare,
  ShieldCheck,
  X,
} from "lucide-react";
import { api, LANGUAGE_LABEL, shortSha, streamJob, timeAgo, type Job, type Preview } from "@/lib/api";
import { cn } from "@/lib/utils";

const STEPS = ["Repository", "Review files", "Index"] as const;
const EXAMPLES = ["shailesh2229/campus-connect", "sindresorhus/is-plain-obj", "vercel/ms", "lukeed/clsx"];
const GH = /^(?:https?:\/\/)?(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+?(?:\.git)?(?:\/.*)?$|^[\w.-]+\/[\w.-]+$/;

export function ImportWizard() {
  const params = useSearchParams();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [url, setUrl] = useState(params.get("url") ?? "");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [job, setJob] = useState<Job | null>(null);
  const [repoId, setRepoId] = useState<number | null>(null);
  const [fullName, setFullName] = useState<string>("");
  const autoRan = useRef(false);

  const valid = GH.test(url.trim());

  const runPreview = async (u = url, branch?: string) => {
    setLoading(true);
    setError(null);
    try {
      const p = await api.preview(u.trim(), branch);
      setPreview(p);
      setExcluded(new Set());
      setStep(1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const u = params.get("url");
    if (u && !autoRan.current && GH.test(u.trim())) {
      autoRan.current = true;
      runPreview(u);
    }
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  const startImport = async () => {
    if (!preview) return;
    setLoading(true);
    setError(null);
    try {
      const r = await api.importRepo(preview.full_name, preview.branch, [...excluded]);
      setJob(r.job);
      setRepoId(r.repo.id);
      setFullName(r.repo.full_name);
      setStep(2);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!job || ["done", "failed", "canceled"].includes(job.status)) return;
    return streamJob(job.id, setJob);
  }, [job?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <main id="main" className="mx-auto w-full min-w-0 max-w-3xl px-5 pb-24 pt-10 sm:px-8">
      <h1 className="text-2xl font-medium tracking-tight text-fg">Import a public repository</h1>
      <p className="mt-1.5 text-[14px] text-fg-muted">
        RepoMind reads one commit, skips secrets and generated files, and builds a searchable index you can ask questions about.
      </p>

      <ol className="mt-8 flex items-center gap-2 text-[12.5px]" aria-label="Progress">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <span
              className={cn(
                "flex h-6 w-6 items-center justify-center rounded-full border text-[11px]",
                i < step ? "border-evidence bg-evidence/15 text-evidence" : i === step ? "border-fg text-fg" : "border-line text-fg-subtle",
              )}
              aria-current={i === step ? "step" : undefined}
            >
              {i < step ? <Check className="h-3 w-3" /> : i + 1}
            </span>
            <span className={i === step ? "text-fg" : "text-fg-subtle"}>{s}</span>
            {i < STEPS.length - 1 && <ChevronRight className="h-3.5 w-3.5 text-fg-subtle" />}
          </li>
        ))}
      </ol>

      {error && (
        <p className="mt-6 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/[0.06] p-3 text-[13px] text-danger" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </p>
      )}

      {step === 0 && (
        <section className="mt-8 rounded-2xl border border-line bg-ink-900 p-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (valid && !loading) runPreview();
            }}
          >
            <label htmlFor="repo-url" className="text-[13px] font-medium text-fg">
              GitHub repository
            </label>
            <div className="mt-2 flex gap-2">
              <input
                id="repo-url"
                autoFocus
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://github.com/owner/repo"
                aria-invalid={!!url && !valid}
                aria-describedby="repo-help"
                className="h-11 min-w-0 flex-1 rounded-lg border border-line-strong bg-ink-850 px-3.5 font-mono text-[13.5px] text-fg placeholder:text-fg-subtle focus:border-evidence/60 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!valid || loading}
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-evidence px-4 text-[13.5px] font-medium text-ink-950 disabled:opacity-40"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                Check
              </button>
            </div>
            <p id="repo-help" className={cn("mt-2 text-[12px]", url && !valid ? "text-danger" : "text-fg-subtle")}>
              {url && !valid ? "Use owner/repo or a github.com URL." : "Public repositories only for now. Nothing is stored until you press Import."}
            </p>
          </form>
          <div className="mt-5">
            <p className="text-[11px] uppercase tracking-[0.12em] text-fg-subtle">Try one</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => {
                    setUrl(ex);
                    runPreview(ex);
                  }}
                  className="rounded-full border border-line px-3 py-1 font-mono text-[12px] text-fg-muted hover:border-line-strong hover:text-fg"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {step === 1 && preview && (
        <ReviewStep
          preview={preview}
          excluded={excluded}
          setExcluded={setExcluded}
          loading={loading}
          onBranch={(b) => runPreview(preview.full_name, b)}
          onBack={() => setStep(0)}
          onImport={startImport}
        />
      )}

      {step === 2 && job && (
        <section className="mt-8 rounded-2xl border border-line bg-ink-900 p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[11px] uppercase tracking-[0.12em] text-fg-subtle">Indexing</p>
              <p className="mt-0.5 text-[15px] font-medium text-fg">{fullName}</p>
            </div>
            {job.commit_sha && <span className="font-mono text-[12px] text-fg-muted">{job.branch} · {shortSha(job.commit_sha)}</span>}
          </div>
          <ol className="mt-6 space-y-2.5" aria-live="polite">
            {job.stages.map((s, i) => {
              const state = job.status === "done" || i < job.stage_index ? "done" : i === job.stage_index && job.status === "running" ? "now" : job.status === "failed" && i === job.stage_index ? "fail" : "wait";
              return (
                <li key={s} className="flex items-center gap-3 text-[13.5px]">
                  <span
                    className={cn(
                      "flex h-6 w-6 items-center justify-center rounded-full border text-[11px]",
                      state === "done" && "border-evidence bg-evidence/15 text-evidence",
                      state === "now" && "border-evidence text-evidence",
                      state === "fail" && "border-danger text-danger",
                      state === "wait" && "border-line text-fg-subtle",
                    )}
                  >
                    {state === "done" ? <Check className="h-3 w-3" /> : state === "now" ? <Loader2 className="h-3 w-3 animate-spin" /> : state === "fail" ? <X className="h-3 w-3" /> : i + 1}
                  </span>
                  <span className={state === "wait" ? "text-fg-subtle" : "text-fg"}>{s}</span>
                  {state === "now" && (
                    <span className="ml-auto flex items-center gap-2">
                      <span className="h-1 w-24 overflow-hidden rounded-full bg-white/[0.06]">
                        <span className="block h-1 rounded-full bg-evidence transition-all" style={{ width: `${Math.round(job.progress * 100)}%` }} />
                      </span>
                      <span className="w-9 text-right tabular-nums text-[12px] text-fg-subtle">{Math.round(job.progress * 100)}%</span>
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
          {job.status === "failed" && <p className="mt-5 rounded-md border border-danger/30 bg-danger/[0.06] p-3 text-[13px] text-danger">{job.error}</p>}
          {job.status === "done" && (
            <div className="mt-6 rounded-lg border border-evidence/30 bg-evidence/[0.06] p-4">
              <p className="text-[13.5px] text-fg">
                {job.counts.up_to_date ? "Already indexed at this commit." : "Indexed."} {String(job.counts.files ?? "")} files · {String(job.counts.chunks ?? "")} chunks
                {job.counts.files_reused ? ` · ${job.counts.files_reused} files reused from the previous index` : ""}
              </p>
              <button
                type="button"
                onClick={() => router.push(`/workspace?repo=${fullName}`)}
                className="mt-3 inline-flex h-10 items-center gap-2 rounded-lg bg-evidence px-4 text-[13.5px] font-medium text-ink-950"
              >
                <MessagesSquare className="h-4 w-4" /> Ask questions
              </button>
              {repoId && (
                <Link href="/dashboard" className="ml-3 text-[13px] text-fg-muted hover:text-fg">
                  Go to dashboard
                </Link>
              )}
            </div>
          )}
          {["queued", "running"].includes(job.status) && (
            <button type="button" onClick={() => api.cancelJob(job.id).then(setJob)} className="mt-5 text-[12.5px] text-fg-subtle hover:text-danger">
              Cancel import
            </button>
          )}
        </section>
      )}
    </main>
  );
}

function ReviewStep({
  preview,
  excluded,
  setExcluded,
  loading,
  onBranch,
  onBack,
  onImport,
}: {
  preview: Preview;
  excluded: Set<string>;
  setExcluded: (s: Set<string>) => void;
  loading: boolean;
  onBranch: (b: string) => void;
  onBack: () => void;
  onImport: () => void;
}) {
  const [filter, setFilter] = useState("");
  const shown = useMemo(() => preview.files.filter((f) => f.path.toLowerCase().includes(filter.toLowerCase())), [preview.files, filter]);
  const selected = preview.files.filter((f) => !excluded.has(f.path));
  const bytes = selected.reduce((a, f) => a + f.size, 0);
  const toggle = (p: string) => {
    const n = new Set(excluded);
    if (n.has(p)) n.delete(p);
    else n.add(p);
    setExcluded(n);
  };
  const totalLangBytes = Object.values(preview.languages).reduce((a, b) => a + b, 0);

  return (
    <section className="mt-8 space-y-5">
      <div className="rounded-2xl border border-line bg-ink-900 p-5">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <a href={preview.html_url} target="_blank" rel="noreferrer" className="text-[16px] font-medium text-fg hover:underline">
              {preview.full_name}
            </a>
            {preview.description && <p className="mt-1 text-[13px] text-fg-muted">{preview.description}</p>}
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="branch" className="sr-only">Branch</label>
            <GitBranch className="h-3.5 w-3.5 text-fg-subtle" />
            <select
              id="branch"
              value={preview.branch}
              onChange={(e) => onBranch(e.target.value)}
              disabled={loading}
              className="h-8 rounded-md border border-line bg-ink-850 px-2 text-[12.5px] text-fg"
            >
              {preview.branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                  {b === preview.default_branch ? " (default)" : ""}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="mt-3 flex items-center gap-2 text-[12.5px] text-fg-muted">
          <GitCommitHorizontal className="h-3.5 w-3.5 text-fg-subtle" />
          <span className="font-mono">{shortSha(preview.commit.sha)}</span>
          <span className="truncate">{preview.commit.message}</span>
          <span className="shrink-0 text-fg-subtle">{timeAgo(preview.commit.committed_at)}</span>
        </p>
        <div className="mt-4 flex h-1.5 overflow-hidden rounded-full bg-white/[0.04]" aria-hidden="true">
          {Object.entries(preview.languages).map(([l, n], i) => (
            <span key={l} style={{ width: `${(n / totalLangBytes) * 100}%`, opacity: 1 - i * 0.13 }} className="bg-evidence" />
          ))}
        </div>
        <p className="mt-2 text-[11.5px] text-fg-subtle">
          {Object.entries(preview.languages)
            .map(([l, n]) => `${LANGUAGE_LABEL[l] ?? l} ${n}`)
            .join(" · ")}{" "}
          files
        </p>
      </div>

      <div className="grid gap-5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="rounded-2xl border border-line bg-ink-900">
          <div className="flex items-center gap-2 border-b border-line p-3">
            <p className="text-[13px] font-medium text-fg">
              Files to index <span className="text-fg-subtle">{selected.length}/{preview.files.length}</span>
            </p>
            <label htmlFor="file-filter" className="sr-only">Filter files</label>
            <input
              id="file-filter"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter"
              className="ml-auto h-7 w-28 rounded border border-line bg-ink-850 px-2 text-[12px] text-fg placeholder:text-fg-subtle"
            />
            <button type="button" onClick={() => setExcluded(new Set())} className="text-[11.5px] text-fg-subtle hover:text-fg">
              All
            </button>
            <button type="button" onClick={() => setExcluded(new Set(shown.map((f) => f.path)))} className="text-[11.5px] text-fg-subtle hover:text-fg">
              None
            </button>
          </div>
          <ul className="max-h-80 overflow-y-auto p-1.5 scrollbar-thin">
            {shown.map((f) => (
              <li key={f.path}>
                <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[12.5px] hover:bg-white/[0.03]">
                  <input type="checkbox" checked={!excluded.has(f.path)} onChange={() => toggle(f.path)} className="accent-[#5ee6d0]" />
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
                  <span className="truncate font-mono text-fg-muted">{f.path}</span>
                  <span className="ml-auto shrink-0 text-[11px] text-fg-subtle">{(f.size / 1024).toFixed(1)} KB</span>
                </label>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-5">
          <div className="rounded-2xl border border-line bg-ink-900 p-4">
            <p className="text-[13px] font-medium text-fg">Estimate</p>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-[12.5px]">
              <div>
                <dt className="text-fg-subtle">Files</dt>
                <dd className="text-fg">{selected.length}</dd>
              </div>
              <div>
                <dt className="text-fg-subtle">Size</dt>
                <dd className="text-fg">{(bytes / 1024).toFixed(0)} KB</dd>
              </div>
              <div>
                <dt className="text-fg-subtle">Embedding tokens</dt>
                <dd className="text-fg">≈ {Math.round(bytes / 4).toLocaleString()}</dd>
              </div>
              <div>
                <dt className="text-fg-subtle">Embedding cost</dt>
                <dd className="text-fg" title={preview.estimate.embedding_model}>
                  $0 · local model
                </dd>
              </div>
            </dl>
          </div>
          <div className="rounded-2xl border border-line bg-ink-900 p-4">
            <p className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
              <ShieldCheck className="h-3.5 w-3.5 text-evidence" /> Not indexed <span className="text-fg-subtle">{preview.skipped_count}</span>
            </p>
            <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto scrollbar-thin">
              {preview.skipped.map((s) => (
                <li key={s.path} className="flex items-baseline gap-2 text-[11.5px]">
                  <span className="truncate font-mono text-fg-muted" title={s.detail ?? ""}>
                    {s.path}
                    {s.count > 1 && <span className="text-fg-subtle"> ({s.count})</span>}
                  </span>
                  <span className={cn("ml-auto shrink-0", s.reason === "secret" ? "text-limit" : "text-fg-subtle")}>{s.reason}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-fg-subtle">Secrets like .env files are never downloaded or sent to a model.</p>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-[13px] text-fg-muted hover:text-fg">
          <ArrowLeft className="h-4 w-4" /> Back
        </button>
        <button
          type="button"
          onClick={onImport}
          disabled={loading || selected.length === 0}
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-evidence px-5 text-[13.5px] font-medium text-ink-950 disabled:opacity-40"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {preview.existing_repo_id ? "Re-index" : "Import"} {selected.length} files
        </button>
      </div>
    </section>
  );
}
