"use client";

import { AlertTriangle, CheckCircle2, CircleSlash, ExternalLink, Info, Link2, Link2Off, Microscope, XCircle } from "lucide-react";
import { formatCost } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { OpenTarget, UiMessage } from "./types";

const METHOD = {
  exact: { label: "Exact symbol", help: "The question names this identifier or file, and this passage defines or uses it." },
  lexical: { label: "Full-text", help: "Shares rare words with the question (IDF-weighted, identifiers split: scoreMatch → score match)." },
  semantic: { label: "Meaning", help: "Close in embedding space (bge-small, cosine similarity) even without shared words." },
  expansion: { label: "Related definition", help: "A short constant used by a top passage, added so values like thresholds are visible." },
} as const;

interface Props {
  message: UiMessage | null;
  onOpen: (t: OpenTarget) => void;
}

export function EvidencePanel({ message, onOpen }: Props) {
  if (!message) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
        <Microscope className="h-8 w-8 text-fg-subtle" />
        <p className="text-[13px] text-fg-muted">Ask a question, then inspect how the answer was grounded.</p>
        <p className="max-w-xs text-[12px] text-fg-subtle">You&apos;ll see every retrieved passage, why it ranked, which ones were cited, and whether each claim is found in the lines it cites.</p>
      </div>
    );
  }

  const retrieval = message.retrieval ?? message.live?.retrieval ?? null;
  const v = message.validation;
  const cited = new Set(message.citations.map((c) => c.evidence_id));
  const done = message.status !== "streaming";

  return (
    <div className="h-full overflow-y-auto p-4 scrollbar-thin">
      {/* outcome */}
      <section aria-label="Outcome" className="mb-5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge message={message} />
          {message.provider && (
            <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[10.5px] text-fg-muted" title={message.model ?? ""}>
              {message.provider === "local" ? "local · " : ""}
              {(message.model ?? message.provider).split("/").pop()}
            </span>
          )}
          {message.duration_ms != null && <span className="text-[11px] text-fg-subtle">{(message.duration_ms / 1000).toFixed(1)} s</span>}
          {!!message.input_tokens && (
            <span className="text-[11px] text-fg-subtle">
              {message.input_tokens.toLocaleString()} in · {message.output_tokens?.toLocaleString()} out · {formatCost(message.cost_usd)}
            </span>
          )}
        </div>
        {v && (
          <dl className="mt-3 grid grid-cols-4 gap-2 text-center">
            <Stat label="Cited" value={v.accepted} />
            <Stat label="Links valid" value={`${v.links_valid}/${v.accepted}`} good={v.links_valid === v.accepted} />
            <Stat label="Claims found" value={`${v.supported}/${v.accepted}`} good={v.accepted > 0 && v.supported === v.accepted} warn={v.unsupported > 0} />
            <Stat label="Rejected" value={v.rejected.length} warn={v.rejected.length > 0} />
          </dl>
        )}
      </section>

      {/* citations */}
      {done && (
        <section aria-label="Citations" className="mb-6">
          <h3 className="mb-2 text-[10px] font-medium uppercase tracking-[0.14em] text-fg-subtle">Citations</h3>
          {message.citations.length === 0 && !v?.rejected.length ? (
            <p className="text-[12.5px] text-fg-subtle">
              {message.answer_status === "insufficient" ? "No claim was made, so nothing is cited." : "This answer has no citations."}
            </p>
          ) : (
            <ul className="space-y-2">
              {message.citations.map((c, i) => (
                <li key={`${c.evidence_id}-${i}`} className="rounded-lg border border-line bg-ink-850/60 p-3">
                  <p className="text-[12.5px] leading-relaxed text-fg/90">“{c.claim}”</p>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                    <button
                      type="button"
                      onClick={() => onOpen({ path: c.path, from: c.start_line, to: c.end_line, key: `${message.id}-${c.evidence_id}` })}
                      className="font-mono text-evidence hover:underline"
                    >
                      {c.evidence_id} · {c.path.split("/").pop()}:{c.start_line}–{c.end_line}
                    </button>
                    <span className={cn("inline-flex items-center gap-1", c.link_valid ? "text-fg-muted" : "text-danger")} title={c.link_valid ? "Path and lines exist at this commit, so the GitHub link resolves" : "Path or lines not in the indexed revision"}>
                      {c.link_valid ? <Link2 className="h-3 w-3" /> : <Link2Off className="h-3 w-3" />}
                      {c.link_valid ? "link valid" : "link invalid"}
                    </span>
                    <span className={cn("inline-flex items-center gap-1", c.supported ? "text-evidence" : "text-limit")} title="Share of the claim's identifiers, numbers and words that appear in the cited lines">
                      {c.supported ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                      {c.supported ? "claim found in lines" : "claim not found in lines"} · {Math.round(c.support * 100)}%
                    </span>
                    {c.auto && <span className="rounded bg-white/[0.06] px-1 text-fg-subtle" title="The model didn't cite this sentence; RepoMind attached the best-matching passage">auto-attached</span>}
                    {c.link_valid && (
                      <a href={c.url} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-fg-subtle hover:text-fg">
                        GitHub <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                  <SupportBar value={c.support} threshold={v?.support_threshold ?? 0.5} />
                </li>
              ))}
              {v?.rejected.map((r, i) => (
                <li key={`rej-${i}`} className="rounded-lg border border-danger/30 bg-danger/[0.06] p-3">
                  <p className="flex items-center gap-1.5 text-[12px] font-medium text-danger">
                    <XCircle className="h-3.5 w-3.5" /> Rejected {r.evidence_id}: {r.reason}
                  </p>
                  {r.claim && <p className="mt-1 text-[12px] text-fg-muted">The citation was removed from: “{r.claim}”</p>}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 flex gap-2 rounded-md bg-white/[0.03] p-2.5 text-[11.5px] leading-relaxed text-fg-subtle">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              <strong className="font-medium text-fg-muted">A valid link is not a verified claim.</strong> A valid link means the file and lines exist at the commit this conversation is pinned to. “Claim found in lines” is a word-level check: the claim&apos;s identifiers, numbers and terms appear in the cited lines. It doesn&apos;t prove the reasoning, so read the highlighted code.
            </span>
          </p>
        </section>
      )}

      {/* retrieval */}
      {retrieval && (
        <section aria-label="Retrieved passages">
          <h3 className="mb-1 text-[10px] font-medium uppercase tracking-[0.14em] text-fg-subtle">Retrieved passages</h3>
          <p className="mb-3 text-[11.5px] leading-relaxed text-fg-subtle">
            Hybrid retrieval: exact symbol, full-text and vector search ({retrieval.candidates_per_list} candidates each), merged with reciprocal rank fusion (score = Σ 1/({retrieval.k} + rank)). Took {retrieval.ms} ms.
            {retrieval.rewritten && (
              <>
                {" "}
                This follow-up was searched together with the previous question.
              </>
            )}
          </p>
          <ol className="space-y-2">
            {retrieval.evidence.map((e) => (
              <li key={e.evidence_id}>
                <button
                  type="button"
                  onClick={() => onOpen({ path: e.path, from: e.start_line, to: e.end_line, key: `${message.id}-${e.evidence_id}` })}
                  className={cn(
                    "w-full rounded-lg border p-2.5 text-left transition-colors hover:border-line-strong",
                    cited.has(e.evidence_id) ? "border-evidence/30 bg-evidence/[0.04]" : "border-line",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className={cn("font-mono text-[11px]", cited.has(e.evidence_id) ? "text-evidence" : "text-fg-subtle")}>{e.evidence_id}</span>
                    <span className="truncate font-mono text-[12px] text-fg">{e.symbol ?? e.path.split("/").pop()}</span>
                    <span className="ml-auto shrink-0 text-[10.5px] text-fg-subtle">{done ? (cited.has(e.evidence_id) ? "cited" : "not cited") : ""}</span>
                  </div>
                  <p className="truncate text-[11px] text-fg-subtle">
                    {e.path}:{e.start_line}–{e.end_line}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {(Object.keys(e.ranks) as (keyof typeof METHOD)[]).map((m) => (
                      <span key={m} title={METHOD[m]?.help} className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-fg-muted">
                        {METHOD[m]?.label ?? m} #{e.ranks[m]}
                        {m === "semantic" && e.raw.semantic != null && <span className="text-fg-subtle"> · cos {e.raw.semantic.toFixed(2)}</span>}
                      </span>
                    ))}
                    <span className="rounded px-1.5 py-0.5 text-[10px] text-fg-subtle" title="Reciprocal rank fusion score">
                      RRF {e.score.toFixed(4)}
                    </span>
                  </div>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

function StatusBadge({ message }: { message: UiMessage }) {
  if (message.status === "streaming")
    return <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-fg-muted">{message.live?.label ?? "Working"}…</span>;
  if (message.status === "canceled") return <Badge tone="muted" icon={CircleSlash} text="Stopped" />;
  if (message.status === "failed") return <Badge tone="danger" icon={XCircle} text="Failed" />;
  if (message.answer_status === "insufficient") return <Badge tone="limit" icon={CircleSlash} text="Not enough evidence" />;
  if (message.answer_status === "unverified") return <Badge tone="limit" icon={AlertTriangle} text="Unverified claims" />;
  return <Badge tone="good" icon={CheckCircle2} text="Grounded answer" />;
}

function Badge({ tone, icon: Icon, text }: { tone: "good" | "limit" | "danger" | "muted"; icon: typeof CheckCircle2; text: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]",
        tone === "good" && "border-evidence/30 bg-evidence/10 text-evidence",
        tone === "limit" && "border-limit/30 bg-limit-soft text-limit",
        tone === "danger" && "border-danger/30 bg-danger/10 text-danger",
        tone === "muted" && "border-line text-fg-muted",
      )}
    >
      <Icon className="h-3 w-3" />
      {text}
    </span>
  );
}

function Stat({ label, value, good, warn }: { label: string; value: number | string; good?: boolean; warn?: boolean }) {
  return (
    <div className="rounded-md border border-line px-1 py-1.5">
      <dd className={cn("text-[14px] font-medium tabular-nums", good ? "text-evidence" : warn ? "text-limit" : "text-fg")}>{value}</dd>
      <dt className="text-[10px] text-fg-subtle">{label}</dt>
    </div>
  );
}

function SupportBar({ value, threshold }: { value: number; threshold: number }) {
  return (
    <div className="relative mt-2 h-1 rounded-full bg-white/[0.06]" aria-hidden="true">
      <div className={cn("h-1 rounded-full", value >= threshold ? "bg-evidence/70" : "bg-limit/70")} style={{ width: `${Math.max(3, value * 100)}%` }} />
      <div className="absolute top-[-2px] h-2 w-px bg-fg-subtle" style={{ left: `${threshold * 100}%` }} />
    </div>
  );
}
