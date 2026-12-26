"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import {
  Info,
  Zap,
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  CircleSlash,
  Clock,
  Copy,
  Download,
  History,
  Loader2,
  Microscope,
  Pin,
  Plus,
  RefreshCw,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Wand2,
} from "lucide-react";
import { shortSha, timeAgo, type Provider, type Thread } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Markdown } from "./Markdown";
import type { UiMessage } from "./types";

const CAMPUS_SUGGESTIONS = [
  { q: "What is the value of MAX_DAYS_APART in matching.ts?", tag: "direct value" },
  { q: "How are lost and found items matched?", tag: "concept" },
  { q: "How does a user get notified when a match is found?", tag: "multi-file" },
  { q: "Does the app send SMS notifications?", tag: "not in repo" },
];
const GENERIC_SUGGESTIONS = [
  { q: "What does this project do and how is it structured?", tag: "overview" },
  { q: "Where is the main entry point?", tag: "navigation" },
  { q: "How are errors handled?", tag: "concept" },
  { q: "Which tests exist and what do they cover?", tag: "tests" },
];

interface Props {
  repoFullName: string;
  isDemo: boolean;
  commit: string;
  messages: UiMessage[];
  busy: boolean;
  input: string;
  setInput: (v: string) => void;
  onAsk: (q: string) => void;
  onStop: () => void;
  onRegenerate: (id: string) => void;
  onFeedback: (id: string, f: "up" | "down" | null) => void;
  onCite: (m: UiMessage, evidenceId: string) => void;
  activeCite: string | null;
  selectedId: string | null;
  onInspect: (id: string) => void;
  providers: Provider[];
  autoProvider: Provider["id"] | null;
  provider: string;
  setProvider: (p: string) => void;
  threads: Thread[];
  threadId: string | null;
  onSelectThread: (id: string) => void;
  onNewThread: () => void;
  onDeleteThread: (id: string) => void;
  exportUrl: string | null;
  composerRef: RefObject<HTMLTextAreaElement | null>;
}

export function ChatPanel(props: Props) {
  const {
    repoFullName,
    isDemo,
    commit,
    messages,
    busy,
    input,
    setInput,
    onAsk,
    onStop,
    composerRef,
    threads,
    threadId,
    onSelectThread,
    onNewThread,
    onDeleteThread,
    exportUrl,
    providers,
    autoProvider,
    provider,
    setProvider,
  } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const last = messages[messages.length - 1];
  const lastLen = last ? last.content.length + (last.live?.stage ?? "").length + last.status.length : 0;
  const stick = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stick.current) el.scrollTo({ top: el.scrollHeight });
  }, [messages.length, lastLen]);

  const suggestions = isDemo ? CAMPUS_SUGGESTIONS : GENERIC_SUGGESTIONS;
  const hq = historyQuery.trim().toLowerCase();
  const shownThreads = hq ? threads.filter((t) => t.title.toLowerCase().includes(hq)) : threads;
  const available = providers.filter((p) => p.available);
  const unavailable = providers.filter((p) => !p.available);
  const resolved = providers.find((p) => p.id === (provider === "auto" ? autoProvider : provider));
  const [modelInfo, setModelInfo] = useState(false);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative flex items-center gap-1 border-b border-line px-3 py-2">
        <button
          type="button"
          onClick={() => setHistoryOpen((v) => !v)}
          aria-expanded={historyOpen}
          className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-fg-muted hover:bg-white/[0.05] hover:text-fg"
        >
          <History className="h-3.5 w-3.5" /> History
          {threads.length > 0 && <span className="text-fg-subtle">{threads.length}</span>}
        </button>
        <button
          type="button"
          onClick={onNewThread}
          disabled={busy || messages.length === 0}
          className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-fg-muted hover:bg-white/[0.05] hover:text-fg disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" /> New
        </button>
        {exportUrl && messages.length > 0 && (
          <a
            href={exportUrl}
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-fg-muted hover:bg-white/[0.05] hover:text-fg"
            title="Download this conversation as Markdown with GitHub links"
          >
            <Download className="h-3.5 w-3.5" /> Export
          </a>
        )}
        <p className="ml-auto hidden items-center gap-1.5 text-[11px] text-fg-subtle sm:inline-flex" title="Every answer in this conversation is grounded in this commit only">
          <Pin className="h-3 w-3" /> pinned to <span className="font-mono text-fg-muted">{shortSha(commit)}</span>
        </p>

        {historyOpen && (
          <div className="absolute left-2 top-11 z-30 w-[min(360px,calc(100%-1rem))] rounded-lg border border-line-strong bg-ink-850 p-1 shadow-2xl">
            {threads.length > 4 && (
              <input
                type="search"
                autoFocus
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setHistoryOpen(false)}
                placeholder="Search conversations"
                aria-label="Search conversations"
                className="mb-1 w-full rounded-md border border-line bg-ink-900 px-2.5 py-1.5 text-[12.5px] text-fg placeholder:text-fg-subtle focus:border-evidence/50 focus:outline-none"
              />
            )}
            {threads.length === 0 ? (
              <p className="p-3 text-[12px] text-fg-subtle">No conversations yet for {repoFullName}.</p>
            ) : shownThreads.length === 0 ? (
              <p className="p-3 text-[12px] text-fg-subtle">No conversation title contains “{historyQuery.trim()}”.</p>
            ) : (
              <ul className="max-h-80 overflow-y-auto scrollbar-thin">
                {shownThreads.map((t) => (
                  <li key={t.id} className="group flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectThread(t.id);
                        setHistoryOpen(false);
                      }}
                      className={cn("min-w-0 flex-1 rounded px-2.5 py-2 text-left hover:bg-white/[0.05]", t.id === threadId && "bg-white/[0.05]")}
                    >
                      <p className="truncate text-[12.5px] text-fg">{t.title}</p>
                      <p className="text-[10.5px] text-fg-subtle">{timeAgo(t.updated_at)}</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteThread(t.id)}
                      className="rounded p-1.5 text-fg-subtle opacity-0 hover:text-danger focus:opacity-100 group-hover:opacity-100"
                      aria-label={`Delete conversation ${t.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-5 scrollbar-thin"
        aria-live="polite"
        aria-busy={busy}
      >
        {messages.length === 0 ? (
          <div className="mx-auto max-w-md pt-6">
            <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-fg-subtle">Ask {repoFullName}</p>
            <h2 className="mt-2 text-xl font-medium tracking-tight text-fg">Answers that point at real lines.</h2>
            <p className="mt-2 text-[13px] leading-relaxed text-fg-muted">
              Every claim cites a passage from commit <span className="font-mono">{shortSha(commit)}</span>. Click a citation to see the lines, or open them on GitHub.
            </p>
            <ul className="mt-5 space-y-2">
              {suggestions.map((s) => (
                <li key={s.q}>
                  <button
                    type="button"
                    onClick={() => onAsk(s.q)}
                    disabled={busy}
                    className="flex w-full items-center gap-3 rounded-lg border border-line px-3 py-2.5 text-left text-[13px] text-fg-muted transition-colors hover:border-line-strong hover:bg-white/[0.02] hover:text-fg disabled:opacity-50"
                  >
                    <span className="flex-1">{s.q}</span>
                    <span className="shrink-0 rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-fg-subtle">{s.tag}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="space-y-6">
            {messages.map((m, i) =>
              m.role === "user" ? (
                <div key={m.id} className="flex justify-end">
                  <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-ink-700 px-4 py-2.5 text-[14px] leading-relaxed text-fg">{m.content}</p>
                </div>
              ) : (
                <AssistantBubble key={m.id} m={m} isLast={i === messages.length - 1} {...props} />
              ),
            )}
          </div>
        )}
      </div>

      <div className="border-t border-line p-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (input.trim() && !busy) onAsk(input.trim());
          }}
          className="rounded-xl border border-line-strong bg-ink-850 transition-colors focus-within:border-evidence/50"
        >
          <label htmlFor="composer" className="sr-only">
            Ask a question about this repository
          </label>
          <textarea
            id="composer"
            ref={composerRef}
            rows={2}
            maxLength={2000}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (input.trim() && !busy) onAsk(input.trim());
              }
            }}
            placeholder={messages.length ? "Ask a follow-up…" : "Ask how something works in this repository…"}
            className="block w-full resize-none bg-transparent px-3.5 pt-3 text-[14px] leading-relaxed text-fg placeholder:text-fg-subtle focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5">
            <div className="relative flex items-center">
              <label htmlFor="provider" className="sr-only">
                Answer model
              </label>
              <Wand2 className="pointer-events-none absolute left-2 h-3 w-3 text-fg-subtle" />
              <select
                id="provider"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                className="h-7 max-w-[220px] appearance-none rounded-md border border-line bg-ink-900 pl-6 pr-6 text-[11.5px] text-fg-muted hover:border-line-strong"
                title={resolved ? `Answers are written by ${resolved.label} (${resolved.model})` : "Pick the model that writes answers"}
              >
                <option value="auto">Auto · {providers.find((p) => p.id === autoProvider)?.label ?? "best available"}</option>
                {available.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-fg-subtle" />
              <button
                type="button"
                onClick={() => setModelInfo((v) => !v)}
                aria-expanded={modelInfo}
                aria-controls="model-info"
                aria-label="How answers are produced"
                className="ml-1 inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-subtle hover:bg-white/[0.05] hover:text-fg"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
              {modelInfo && (
                <div
                  id="model-info"
                  role="note"
                  className="absolute bottom-9 left-0 z-20 w-[min(22rem,calc(100vw-3rem))] rounded-lg border border-line-strong bg-ink-850 p-3 text-[12px] leading-relaxed text-fg-muted shadow-xl"
                >
                  <p>
                    <span className="text-fg">AI models</span> write an answer from the retrieved passages and cite every sentence.
                    {resolved && resolved.id !== "extractive" && <> Right now that&apos;s {resolved.label}.</>}
                  </p>
                  <p className="mt-1.5">
                    <span className="text-fg">Extractive</span> uses no model: it quotes a definition or lists the best passages. Instant, but not a written explanation.
                  </p>
                  <p className="mt-1.5">
                    In Auto, a question about a constant&apos;s value is answered straight from the parsed code, a question naming something the repository never mentions is answered from the index at once, and a repeated question reuses the earlier answer at the same commit.
                  </p>
                  {unavailable.length > 0 && (
                    <p className="mt-1.5 border-t border-line pt-1.5 text-fg-subtle">
                      Not set up on this server: {unavailable.map((p) => `${p.label}${p.reason ? ` (${p.reason})` : ""}`).join("; ")}
                    </p>
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden text-[10.5px] text-fg-subtle sm:inline">
                <kbd className="rounded border border-line px-1">/</kbd> to focus
              </span>
              {busy ? (
                <button
                  type="button"
                  onClick={onStop}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-[12px] text-fg hover:bg-white/[0.06]"
                >
                  <Square className="h-3 w-3 fill-current" /> Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim()}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-evidence text-ink-950 transition-opacity disabled:opacity-30"
                  aria-label="Send question"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

function AssistantBubble({
  m,
  isLast,
  busy,
  onAsk,
  onRegenerate,
  onFeedback,
  onCite,
  activeCite,
  selectedId,
  onInspect,
}: Props & { m: UiMessage; isLast: boolean }) {
  const [copied, setCopied] = useState(false);
  const streaming = m.status === "streaming";
  const elapsed = useElapsed(streaming ? m.live?.startedAt : undefined);

  return (
    <article className={cn("group rounded-xl", selectedId === m.id && "ring-1 ring-line-strong ring-offset-8 ring-offset-ink-950")} aria-label="Answer">
      {streaming && !m.content && (
        <p className="flex items-center gap-2 text-[13px] text-fg-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-evidence" />
          {m.live?.label ?? "Working"}… <span className="tabular-nums text-fg-subtle">{elapsed}s</span>
        </p>
      )}
      {streaming && !m.content && (m.live?.retrieval?.evidence.length ?? 0) > 0 && (
        <div className="mt-2.5 rounded-lg border border-line bg-ink-900/60 p-2.5">
          <p className="text-[11px] text-fg-subtle">
            Found {m.live!.retrieval!.evidence.length} passages in {m.live!.retrieval!.ms} ms. The answer will cite these:
          </p>
          <ul className="mt-1.5 space-y-0.5">
            {m.live!.retrieval!.evidence.slice(0, 3).map((e) => (
              <li key={e.evidence_id}>
                <button
                  type="button"
                  onClick={() => onCite(m, e.evidence_id)}
                  className="flex w-full min-w-0 items-center gap-2 rounded px-1 py-0.5 text-left font-mono text-[11.5px] text-fg-muted hover:bg-white/[0.04] hover:text-fg"
                >
                  <span className="shrink-0 text-evidence">{e.evidence_id}</span>
                  <span className="truncate">{e.path}:{e.start_line}–{e.end_line}</span>
                  {e.symbol && <span className="ml-auto hidden shrink-0 text-fg-subtle sm:inline">{e.symbol}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {m.status === "failed" && (
        <p className="mb-2 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/[0.06] p-3 text-[13px] text-danger">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {m.error ?? "The answer failed."}
        </p>
      )}
      {m.content && (
        <Markdown
          text={m.content}
          citations={m.citations}
          evidence={(m.retrieval ?? m.live?.retrieval)?.evidence}
          onCite={(id) => onCite(m, id)}
          activeCite={activeCite?.startsWith(m.id) ? activeCite.slice(m.id.length + 1) : null}
          streaming={streaming}
        />
      )}
      {streaming && m.content && (
        <p className="mt-2 text-[11px] text-fg-subtle">
          {m.live?.label} · <span className="tabular-nums">{elapsed}s</span>
        </p>
      )}

      {!streaming && m.answer_status === "unverified" && (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-limit/30 bg-limit-soft p-2.5 text-[12px] text-limit">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          The cited lines don&apos;t contain what this answer claims. Treat it as unverified and check the source.
        </p>
      )}
      {!streaming && m.answer_status === "insufficient" && m.status === "complete" && (
        <p className="mt-3 flex items-start gap-2 text-[12px] text-fg-subtle">
          <CircleSlash className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          RepoMind says so instead of guessing. Try naming a file or symbol, or search the code.
        </p>
      )}
      {m.status === "canceled" && <p className="mt-2 text-[11.5px] text-fg-subtle">Stopped.</p>}

      {!streaming && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-1 text-fg-subtle">
            <IconButton
              label={copied ? "Copied" : "Copy answer"}
              onClick={async () => {
                await navigator.clipboard?.writeText(m.content).catch(() => {});
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              }}
            >
              {copied ? <Check className="h-3.5 w-3.5 text-evidence" /> : <Copy className="h-3.5 w-3.5" />}
            </IconButton>
            <IconButton label="Regenerate" onClick={() => onRegenerate(m.id)} disabled={busy}>
              <RefreshCw className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton label="Helpful" pressed={m.feedback === "up"} onClick={() => onFeedback(m.id, m.feedback === "up" ? null : "up")}>
              <ThumbsUp className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton label="Not helpful" pressed={m.feedback === "down"} onClick={() => onFeedback(m.id, m.feedback === "down" ? null : "down")}>
              <ThumbsDown className="h-3.5 w-3.5" />
            </IconButton>
            <button
              type="button"
              onClick={() => onInspect(m.id)}
              className="ml-1 inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[11.5px] hover:bg-white/[0.05] hover:text-fg"
            >
              <Microscope className="h-3.5 w-3.5" /> Evidence
              {m.validation && m.validation.accepted > 0 && (
                <span className={cn(m.validation.unsupported || m.validation.rejected.length ? "text-limit" : "text-evidence")}>
                  {m.validation.supported}/{m.validation.accepted}
                </span>
              )}
            </button>
            <AnswerMeta m={m} />
          </div>
          {isLast && m.followups.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {m.followups.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => onAsk(f)}
                  disabled={busy}
                  className="rounded-full border border-line px-2.5 py-1 text-[11.5px] text-fg-muted transition-colors hover:border-evidence/40 hover:text-fg disabled:opacity-40"
                >
                  {f.replace(/`/g, "")}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </article>
  );
}

const PATH_LABEL: Record<string, string> = {
  direct: "Read from the parsed definition, no model needed",
  cache: "Same question was answered earlier at this commit with this model",
  extractive: "Quoted passages, no model",
};

function AnswerMeta({ m }: { m: UiMessage }) {
  const v = m.validation;
  const t = v?.timings;
  const secs = (ms: number | null | undefined) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)} s`);
  const detail = t
    ? `Retrieval ${secs(t.retrieval_ms)} · first text ${secs(t.first_token_ms)} · total ${secs(m.duration_ms)}`
    : m.duration_ms != null
      ? `Total ${secs(m.duration_ms)}`
      : "";
  const path = v?.path;
  const model = m.model?.split("/").pop();
  return (
    <span className="ml-auto inline-flex items-center gap-1.5 text-[10.5px]" title={[path && PATH_LABEL[path], detail].filter(Boolean).join("\n")}>
      {path === "direct" && <span className="inline-flex items-center gap-1 text-evidence"><Zap className="h-3 w-3" /> parsed code</span>}
      {path === "cache" && <span className="inline-flex items-center gap-1 text-evidence"><History className="h-3 w-3" /> earlier answer</span>}
      {path === "absent" && <span className="inline-flex items-center gap-1 text-limit" title="A term from the question appears nowhere in the indexed code, so no model was asked"><Zap className="h-3 w-3" /> index check</span>}
      {m.duration_ms != null && (
        <span className="inline-flex items-center gap-1">
          <Clock className="h-3 w-3" />
          {secs(m.duration_ms)}
        </span>
      )}
      {model && path !== "direct" && <span className="hidden font-mono sm:inline">{model}</span>}
    </span>
  );
}

function IconButton({
  label,
  onClick,
  children,
  pressed,
  disabled,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  pressed?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      className={cn("inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-white/[0.05] hover:text-fg disabled:opacity-40", pressed && "text-evidence")}
    >
      {children}
    </button>
  );
}

function useElapsed(since?: number) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, [since]);
  return since && now ? Math.max(0, (now - since) / 1000).toFixed(1) : "0.0";
}
