"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Network,
  PanelLeftOpen,
  PanelLeftClose,
  Keyboard,
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FolderTree,
  GitBranch,
  LayoutDashboard,
  Loader2,
  MessagesSquare,
  Microscope,
  Plus,
  ScrollText,
} from "lucide-react";
import { LogoMark } from "@/components/site/Logo";
import {
  sessionCache,
  treeFor,
  api,
  shortSha,
  streamAnswer,
  streamJob,
  type Job,
  type Provider,
  type Repo,
  type SkippedRow,
  type Thread,
  type TreeFile,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { ChatPanel } from "./ChatPanel";
import { EvidencePanel } from "./EvidencePanel";
import { FilesPanel } from "./FilesPanel";
import { SourcePanel } from "./SourcePanel";
import type { OpenTarget, UiMessage } from "./types";

type MobileTab = "files" | "ask" | "source";
type RightTab = "source" | "evidence";

export function Workspace() {
  const params = useSearchParams();
  const router = useRouter();
  const repoParam = params.get("repo");

  const [repo, setRepo] = useState<Repo | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [indexJob, setIndexJob] = useState<Job | null>(null);
  const [files, setFiles] = useState<TreeFile[]>([]);
  const [skipped, setSkipped] = useState<SkippedRow[]>([]);
  const [treeLoaded, setTreeLoaded] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [treeAttempt, setTreeAttempt] = useState(0);
  const [filesHidden, setFilesHidden] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [autoProvider, setAutoProvider] = useState<Provider["id"] | null>(null);
  const [provider, setProviderState] = useState("auto");
  const [threads, setThreads] = useState<Thread[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [target, setTarget] = useState<OpenTarget | null>(null);
  const [tabs, setTabs] = useState<string[]>([]);
  const [focusKey, setFocusKey] = useState(0);
  const [rightTab, setRightTab] = useState<RightTab>("source");
  const [mobileTab, setMobileTab] = useState<MobileTab>("ask");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [widths, setWidths] = useState({ left: 260, right: 560 });
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const askedFromUrl = useRef(false);
  const closeStream = useRef<(() => void) | null>(null);

  // ------------------------------------------------------------ loading

  const loadRepo = useCallback(async () => {
    setRepoError(null);
    // show the last known copy at once (stale-while-revalidate), then refresh from the API
    const cacheKey = repoParam && repoParam.includes("/") ? `repo.${repoParam.toLowerCase()}` : "repo.demo";
    const cached = sessionCache.get<Repo>(cacheKey);
    if (cached?.active_revision) setRepo((r) => r ?? cached);
    try {
      let r: Repo | undefined;
      if (repoParam && repoParam.includes("/")) {
        const [o, n] = repoParam.split("/");
        r = await api.lookup(o, n);
      } else {
        const all = await api.repos();
        r = all.find((x) => x.is_demo) ?? all[0];
      }
      if (!r) throw new Error("No repository is available yet. Import one from the dashboard.");
      sessionCache.set(cacheKey, r);
      setRepo(r);
      if (!r.active_revision && r.latest_job) setIndexJob(r.latest_job);
    } catch (e) {
      if (!cached?.active_revision) setRepoError(e instanceof Error ? e.message : String(e));
    }
  }, [repoParam]);

  useEffect(() => {
    const t = setTimeout(() => {
      loadRepo();
      // restore saved preferences after mount (keeps the server render deterministic)
      const saved = localStorage.getItem("repomind.provider");
      if (saved) setProviderState(saved);
      try {
        const w = JSON.parse(localStorage.getItem("repomind.widths") ?? "null");
        if (w?.left && w?.right) setWidths(w);
      } catch {}
      if (localStorage.getItem("repomind.filesHidden") === "1") setFilesHidden(true);
    }, 0);
    api
      .providers()
      .then((p) => {
        setProviders(p.providers);
        setAutoProvider(p.auto);
        // a saved choice that isn't set up on this server falls back to Auto
        const saved = localStorage.getItem("repomind.provider");
        if (saved && saved !== "auto" && !p.providers.some((x) => x.id === saved && x.available)) setProviderState("auto");
      })
      .catch(() => {});
    return () => clearTimeout(t);
  }, [loadRepo]);

  // follow indexing until the first revision is ready
  useEffect(() => {
    if (!indexJob || repo?.active_revision) return;
    if (["done", "failed", "canceled"].includes(indexJob.status)) {
      if (indexJob.status !== "done") return;
      const t = setTimeout(loadRepo, 0);
      return () => clearTimeout(t);
    }
    return streamJob(indexJob.id, (j) => {
      setIndexJob(j);
      if (j.status === "done") loadRepo();
    });
  }, [indexJob?.id, indexJob?.status, repo?.active_revision, loadRepo]); // eslint-disable-line react-hooks/exhaustive-deps

  const repoId = repo?.active_revision ? repo.id : null;
  const revisionId = repo?.active_revision?.id ?? null;

  useEffect(() => {
    if (!repoId || !revisionId) return;
    treeFor(repoId, revisionId).then((t) => {
      setTreeLoaded(true);
      setFiles(t.files);
      setSkipped(t.skipped);
      // ?path= (from the architecture map) opens that file; otherwise the README
      const wanted = params.get("path");
      const fromUrl = wanted ? t.files.find((f) => f.path === wanted) : undefined;
      if (fromUrl) {
        setTarget({ path: fromUrl.path });
        setTabs((ts) => (ts.includes(fromUrl.path) ? ts : [...ts, fromUrl.path]));
        setRightTab("source");
        setMobileTab("source");
      } else if (!target) {
        const first = t.files.find((f) => /(^|\/)README\.md$/i.test(f.path)) ?? t.files[0];
        if (first) {
          setTarget({ path: first.path });
          setTabs([first.path]);
        }
      }
    }).catch((e) => {
      setTreeLoaded(true);
      setTreeError(e instanceof Error ? e.message : String(e));
    });
    api.threads(repoId).then(setThreads).catch(() => {});
  }, [repoId, revisionId, treeAttempt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => closeStream.current?.(), []);

  const setProvider = (p: string) => {
    setProviderState(p);
    localStorage.setItem("repomind.provider", p);
  };

  // ------------------------------------------------------------ navigation

  const open = useCallback((t: OpenTarget) => {
    setTarget(t);
    setTabs((ts) => (ts.includes(t.path) ? ts : [...ts, t.path].slice(-8)));
    setFocusKey((k) => k + 1);
    setRightTab("source");
    setMobileTab("source");
  }, []);

  const closeTab = (path: string) => {
    setTabs((ts) => {
      const next = ts.filter((p) => p !== path);
      if (target?.path === path) setTarget(next.length ? { path: next[next.length - 1] } : null);
      return next;
    });
  };

  const patch = (id: string, fn: (m: UiMessage) => UiMessage) => setMessages((ms) => ms.map((m) => (m.id === id ? fn(m) : m)));

  const follow = useCallback((assistantId: string) => {
    closeStream.current?.();
    setStreamingId(assistantId);
    setSelectedId(assistantId);
    closeStream.current = streamAnswer(assistantId, (ev) => {
      if (ev.type === "status") {
        patch(assistantId, (m) => ({ ...m, live: { ...(m.live ?? { startedAt: Date.now() }), stage: ev.data.stage, label: ev.data.label } as UiMessage["live"] }));
      } else if (ev.type === "retrieval") {
        patch(assistantId, (m) => ({ ...m, live: { ...m.live!, retrieval: ev.data } }));
      } else if (ev.type === "token") {
        patch(assistantId, (m) => ({ ...m, content: m.content + ev.data.text }));
      } else if (ev.type === "done" || ev.type === "error") {
        const final = ev.type === "done" ? ev.data : ev.data.message_obj;
        patch(assistantId, (m) =>
          final ? { ...final } : { ...m, status: "failed", error: ev.type === "error" ? ev.data.message : null, live: undefined },
        );
        setStreamingId(null);
        if (final?.citations?.length) {
          const c = final.citations[0];
          setTarget({ path: c.path, from: c.start_line, to: c.end_line, key: `${final.id}-${c.evidence_id}` });
          setTabs((ts) => (ts.includes(c.path) ? ts : [...ts, c.path].slice(-8)));
          setFocusKey((k) => k + 1);
          setRightTab("source");
        } else if (final) {
          setRightTab("evidence");
        }
      }
    });
  }, []);

  const refreshThreads = useCallback(() => {
    if (repoId) api.threads(repoId).then(setThreads).catch(() => {});
  }, [repoId]);

  const ask = useCallback(
    async (question: string) => {
      if (!repoId || streamingId) return;
      setNotice(null);
      setInput("");
      setMobileTab("ask");
      try {
        let tid = threadId;
        if (!tid) {
          const t = await api.createThread(repoId);
          tid = t.id;
          setThreadId(t.id);
        }
        const { user, assistant } = await api.ask(tid, question, provider);
        setMessages((ms) => [...ms, user, { ...assistant, live: { stage: "queued", label: "Starting", startedAt: Date.now() } }]);
        follow(assistant.id);
        setTimeout(refreshThreads, 300);
      } catch (e) {
        setNotice(e instanceof Error ? e.message : String(e));
        setInput(question);
      }
    },
    [repoId, streamingId, threadId, provider, follow, refreshThreads],
  );

  const stop = () => {
    if (!streamingId) return;
    const id = streamingId;
    setMessages((ms) => ms.map((m) => (m.id === id && m.live ? { ...m, live: { ...m.live, stage: "stopping", label: "Stopping…" } } : m)));
    api.cancel(id).catch(() => {});
  };

  const regenerate = async (id: string) => {
    if (streamingId) return;
    try {
      const { assistant } = await api.regenerate(id, provider);
      setMessages((ms) => ms.map((m) => (m.id === id ? { ...assistant, live: { stage: "queued", label: "Starting", startedAt: Date.now() } } : m)));
      follow(assistant.id);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  };

  const feedback = (id: string, value: "up" | "down" | null) => {
    patch(id, (m) => ({ ...m, feedback: value }));
    api.feedback(id, value).catch(() => {});
  };

  const selectThread = async (id: string) => {
    closeStream.current?.();
    setStreamingId(null);
    const t = await api.thread(id);
    setThreadId(t.id);
    setMessages(t.messages ?? []);
    const lastA = [...(t.messages ?? [])].reverse().find((m) => m.role === "assistant");
    setSelectedId(lastA?.id ?? null);
    if (lastA?.status === "streaming") follow(lastA.id);
    if (t.revision_id !== repo?.active_revision?.id)
      setNotice("This conversation is pinned to an earlier commit. Its citations still point at that commit; the file view shows the current index.");
    else setNotice(null);
  };

  const newThread = () => {
    closeStream.current?.();
    setStreamingId(null);
    setThreadId(null);
    setMessages([]);
    setSelectedId(null);
    setNotice(null);
    requestAnimationFrame(() => composerRef.current?.focus());
  };

  const deleteThread = async (id: string) => {
    await api.deleteThread(id).catch(() => {});
    if (id === threadId) newThread();
    refreshThreads();
  };

  const onCite = (m: UiMessage, eid: string) => {
    const c = m.citations.find((x) => x.evidence_id === eid) ?? (m.retrieval ?? m.live?.retrieval)?.evidence.find((e) => e.evidence_id === eid);
    if (!c) return;
    setSelectedId(m.id);
    open({ path: c.path, from: c.start_line, to: c.end_line, key: `${m.id}-${eid}` });
  };

  // ?q= from the landing page asks once the repository is ready
  useEffect(() => {
    const q = params.get("q");
    if (q && repoId && !askedFromUrl.current) {
      askedFromUrl.current = true;
      ask(q);
      router.replace(repoParam ? `/workspace?repo=${repoParam}` : "/workspace", { scroll: false });
    }
  }, [params, repoId, ask, router, repoParam]);

  // keyboard: "/" focuses the composer, ⌘/Ctrl+K focuses code search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setFilesHidden(false);
        setMobileTab("files");
        requestAnimationFrame(() => searchRef.current?.focus());
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setFilesHidden((v) => {
          localStorage.setItem("repomind.filesHidden", v ? "0" : "1");
          return !v;
        });
      } else if (e.key === "?" && !typing) {
        e.preventDefault();
        setShortcutsOpen(true);
      } else if (e.key === "/" && !typing) {
        e.preventDefault();
        setMobileTab("ask");
        requestAnimationFrame(() => composerRef.current?.focus());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ------------------------------------------------------------ resizable panels

  const drag = (side: "left" | "right") => (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const start = { ...widths };
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      setWidths(
        side === "left"
          ? { ...start, left: Math.min(420, Math.max(190, start.left + dx)) }
          : { ...start, right: Math.min(window.innerWidth * 0.6, Math.max(360, start.right - dx)) },
      );
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setWidths((w) => {
        localStorage.setItem("repomind.widths", JSON.stringify(w));
        return w;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // ------------------------------------------------------------ render

  if (repoError) return <FullMessage title="Couldn't open the workspace" body={repoError} onRetry={loadRepo} />;
  if (!repo) return <FullMessage title="Loading repository" body="Connecting to the RepoMind API…" spinner />;
  if (!repo.active_revision) return <IndexingScreen repo={repo} job={indexJob} />;

  const rev = repo.active_revision;
  const selected = messages.find((m) => m.id === selectedId && m.role === "assistant") ?? null;
  const thread = threads.find((t) => t.id === threadId);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-ink-950">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-ink-900/80 px-3 backdrop-blur sm:px-4">
        <Link href="/" className="shrink-0" aria-label="RepoMind home">
          <LogoMark />
        </Link>
        <span className="text-fg-subtle" aria-hidden="true">
          /
        </span>
        <a href={repo.html_url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1.5 hover:text-fg" title="Open repository on GitHub">
          <span className="truncate text-sm font-medium text-fg">
            <span className="hidden text-fg-muted sm:inline">{repo.owner}/</span>
            {repo.name}
          </span>
          <ExternalLink className="h-3 w-3 shrink-0 text-fg-subtle" />
        </a>
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard?.writeText(rev.commit_sha).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line bg-ink-850 px-2 py-1 font-mono text-[11px] text-fg-muted transition-colors hover:border-line-strong hover:text-fg"
          title={`${rev.commit_message ?? ""}\nCopy full commit SHA`}
          aria-label={`Branch ${rev.branch}, commit ${shortSha(rev.commit_sha)}. Copy full SHA`}
        >
          <GitBranch className="h-3 w-3" />
          <span className="hidden sm:inline">{rev.branch} ·</span> {shortSha(rev.commit_sha)}
          {copied ? <Check className="h-3 w-3 text-evidence" /> : <Copy className="h-3 w-3 opacity-50" />}
        </button>

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setFilesHidden((v) => {
                localStorage.setItem("repomind.filesHidden", v ? "0" : "1");
                return !v;
              });
            }}
            aria-pressed={!filesHidden}
            aria-label={filesHidden ? "Show files panel" : "Hide files panel"}
            title={`${filesHidden ? "Show" : "Hide"} files (⌘B)`}
            className="hidden h-8 w-8 items-center justify-center rounded-md text-fg-muted hover:bg-white/[0.05] hover:text-fg lg:inline-flex"
          >
            {filesHidden ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            className="hidden h-8 w-8 items-center justify-center rounded-md text-fg-muted hover:bg-white/[0.05] hover:text-fg sm:inline-flex"
          >
            <Keyboard className="h-4 w-4" />
          </button>
          <Link
            href={`/architecture${repo.is_demo ? "" : `?repo=${repo.full_name}`}`}
            aria-label="Architecture map"
            title="Architecture map: files and their imports"
            className="hidden h-8 w-8 items-center justify-center rounded-md text-fg-muted hover:bg-white/[0.05] hover:text-fg sm:inline-flex"
          >
            <Network className="h-4 w-4" />
          </Link>
          <span className="hidden items-center gap-1.5 text-[12px] text-fg-muted lg:inline-flex" title={`Embeddings: ${rev.embedding_model} · parser ${rev.parser_version}`}>
            <span className="h-1.5 w-1.5 rounded-full bg-evidence" aria-hidden="true" />
            Indexed · {rev.file_count} files · {rev.chunk_count} chunks
          </span>
          {repo.is_demo && (
            <span className="hidden rounded-full border border-evidence/30 bg-evidence/10 px-2 py-0.5 text-[11px] text-evidence md:inline" title="Real public repository, indexed by the live backend">
              Demo repo · live index
            </span>
          )}
          <Link
            href="/import"
            className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[12px] text-fg-muted transition-colors hover:bg-white/[0.05] hover:text-fg"
            aria-label="Import a repository"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Import</span>
          </Link>
          <Link
            href="/dashboard"
            className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[12px] text-fg-muted transition-colors hover:bg-white/[0.05] hover:text-fg"
            aria-label="Dashboard"
          >
            <LayoutDashboard className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Dashboard</span>
          </Link>
        </div>
      </header>

      {notice && (
        <div className="flex shrink-0 items-center gap-2 border-b border-limit/20 bg-limit-soft px-4 py-1.5 text-[12px] text-limit" role="status">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-limit/70 hover:text-limit">
            Dismiss
          </button>
        </div>
      )}

      <main id="main" className="flex min-h-0 flex-1">
        <section
          aria-label="Files and search"
          className={cn(
            "min-h-0 w-full shrink-0 border-r border-line bg-ink-900/40 lg:w-[var(--left)]",
            filesHidden ? "lg:hidden" : "lg:block",
            mobileTab === "files" ? "block" : "hidden",
          )}
          style={{ ["--left" as string]: `${widths.left}px` }}
        >
          <FilesPanel
            repoId={repo.id}
            files={files}
            skipped={skipped}
            loading={!treeLoaded}
            treeError={treeError}
            onRetry={() => {
              setTreeError(null);
              setTreeLoaded(false);
              setTreeAttempt((n) => n + 1);
            }}
            activePath={target?.path ?? null}
            onOpen={open}
            searchRef={searchRef}
          />
        </section>
        <div role="separator" aria-orientation="vertical" aria-label="Resize files panel" onPointerDown={drag("left")} className={cn("hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-evidence/30", !filesHidden && "lg:block")} />

        <section aria-label="Chat" className={cn("min-h-0 min-w-0 flex-1 border-r border-line lg:block", mobileTab === "ask" ? "block" : "hidden")}>
          <ChatPanel
            repoFullName={repo.full_name}
            isDemo={repo.is_demo}
            commit={rev.commit_sha}
            messages={messages}
            busy={!!streamingId}
            input={input}
            setInput={setInput}
            onAsk={ask}
            onStop={stop}
            onRegenerate={regenerate}
            onFeedback={feedback}
            onCite={onCite}
            activeCite={target?.key ?? null}
            selectedId={selectedId}
            onInspect={(id) => {
              setSelectedId(id);
              setRightTab("evidence");
              setMobileTab("source");
            }}
            providers={providers}
            autoProvider={autoProvider}
            provider={provider}
            setProvider={setProvider}
            threads={threads}
            threadId={thread?.id ?? threadId}
            onSelectThread={selectThread}
            onNewThread={newThread}
            onDeleteThread={deleteThread}
            exportUrl={threadId ? api.exportUrl(threadId) : null}
            composerRef={composerRef}
          />
        </section>
        <div role="separator" aria-orientation="vertical" aria-label="Resize source panel" onPointerDown={drag("right")} className="hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-evidence/30 lg:block" />

        <section
          aria-label="Source and evidence"
          className={cn("min-h-0 w-full shrink-0 flex-col bg-ink-900 lg:flex lg:w-[var(--right)]", mobileTab === "source" ? "flex" : "hidden")}
          style={{ ["--right" as string]: `${widths.right}px` }}
        >
          <div className="flex shrink-0 gap-1 border-b border-line px-2 pt-2" role="tablist" aria-label="Right panel">
            {(
              [
                ["source", "Source", ScrollText],
                ["evidence", "Evidence", Microscope],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={rightTab === key}
                onClick={() => setRightTab(key)}
                className={cn(
                  "relative inline-flex items-center gap-1.5 rounded-t-md px-3 pb-2.5 pt-1.5 text-[12.5px] transition-colors",
                  rightTab === key ? "text-fg" : "text-fg-subtle hover:text-fg-muted",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
                {key === "evidence" && selected && (selected.validation?.rejected.length || selected.validation?.unsupported) ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-limit" aria-label="has rejected or unsupported citations" />
                ) : null}
                {rightTab === key && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-evidence" />}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1" role="tabpanel">
            {rightTab === "source" ? (
              <SourcePanel
                repoId={repo.id}
                repoFullName={repo.full_name}
                target={target}
                focusKey={focusKey}
                tabs={tabs}
                onOpen={open}
                onCloseTab={closeTab}
                onAsk={ask}
              />
            ) : (
              <EvidencePanel message={selected} onOpen={open} />
            )}
          </div>
        </section>
      </main>
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}

      <nav className="grid shrink-0 grid-cols-3 border-t border-line bg-ink-900 lg:hidden" aria-label="Workspace panels">
        {(
          [
            ["files", "Files", FolderTree],
            ["ask", "Ask", MessagesSquare],
            ["source", "Source", ScrollText],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setMobileTab(key)}
            aria-current={mobileTab === key ? "page" : undefined}
            className={cn("flex flex-col items-center gap-1 py-2.5 text-[11px] transition-colors", mobileTab === key ? "text-evidence" : "text-fg-subtle")}
          >
            <Icon className="h-[18px] w-[18px]" />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

function FullMessage({ title, body, spinner, onRetry }: { title: string; body: string; spinner?: boolean; onRetry?: () => void }) {
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-ink-950 p-8 text-center">
      <LogoMark />
      <h1 className="mt-2 flex items-center gap-2 text-lg font-medium text-fg">
        {spinner && <Loader2 className="h-4 w-4 animate-spin text-evidence" />}
        {title}
      </h1>
      <p className="max-w-md text-[13.5px] leading-relaxed text-fg-muted">{body}</p>
      {!spinner && (
        <div className="mt-2 flex gap-2">
          {onRetry && (
            <button type="button" onClick={onRetry} className="rounded-md bg-evidence px-3 py-1.5 text-[13px] font-medium text-ink-950">
              Try again
            </button>
          )}
          <Link href="/workspace" className="rounded-md border border-line px-3 py-1.5 text-[13px] text-fg-muted hover:text-fg">
            Open the demo
          </Link>
          <Link href="/import" className="rounded-md bg-evidence px-3 py-1.5 text-[13px] font-medium text-ink-950">
            Import a repository
          </Link>
        </div>
      )}
    </div>
  );
}

function IndexingScreen({ repo, job }: { repo: Repo; job: Job | null }) {
  const stages = job?.stages ?? ["Resolve", "Filter", "Parse", "Split", "Annotate", "Embed", "Publish"];
  return (
    <div className="flex h-dvh flex-col items-center justify-center bg-ink-950 p-6">
      <div className="w-full max-w-md rounded-2xl border border-line bg-ink-900 p-6">
        <p className="text-[11px] uppercase tracking-[0.14em] text-fg-subtle">Indexing</p>
        <h1 className="mt-1 text-lg font-medium text-fg">{repo.full_name}</h1>
        {job?.status === "failed" ? (
          <p className="mt-4 rounded-md border border-danger/30 bg-danger/[0.06] p-3 text-[13px] text-danger">{job.error}</p>
        ) : (
          <ol className="mt-5 space-y-2" aria-live="polite">
            {stages.map((s, i) => {
              const state = !job ? "wait" : i < job.stage_index || job.status === "done" ? "done" : i === job.stage_index ? "now" : "wait";
              return (
                <li key={s} className="flex items-center gap-3 text-[13px]">
                  <span
                    className={cn(
                      "flex h-5 w-5 items-center justify-center rounded-full border text-[10px]",
                      state === "done" && "border-evidence bg-evidence/15 text-evidence",
                      state === "now" && "border-evidence text-evidence",
                      state === "wait" && "border-line text-fg-subtle",
                    )}
                  >
                    {state === "done" ? <Check className="h-3 w-3" /> : state === "now" ? <Loader2 className="h-3 w-3 animate-spin" /> : i + 1}
                  </span>
                  <span className={state === "wait" ? "text-fg-subtle" : "text-fg"}>{s}</span>
                  {state === "now" && <span className="ml-auto tabular-nums text-fg-subtle">{Math.round((job?.progress ?? 0) * 100)}%</span>}
                </li>
              );
            })}
          </ol>
        )}
        <p className="mt-5 text-[12px] text-fg-subtle">The workspace opens by itself when the index is published.</p>
      </div>
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ["/", "Focus the question box"],
  ["Enter", "Send the question (Shift+Enter for a new line)"],
  ["⌘K / Ctrl+K", "Search the code"],
  ["⌘B / Ctrl+B", "Show or hide the files panel"],
  ["⌘F / Ctrl+F", "Find in the open file (source panel)"],
  ["Click a line number", "Select a line; Shift+click to extend the selection"],
  ["Esc", "Leave fullscreen, close menus and dialogs"],
  ["?", "Show this list"],
];

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-line-strong bg-ink-900 p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 id="shortcuts-title" className="text-[15px] font-medium text-fg">Keyboard shortcuts</h2>
          <button ref={closeRef} type="button" onClick={onClose} className="rounded-md px-2 py-1 text-[12px] text-fg-muted hover:bg-white/[0.05] hover:text-fg">
            Close
          </button>
        </div>
        <dl className="mt-4 space-y-2">
          {SHORTCUTS.map(([k, d]) => (
            <div key={k} className="flex items-baseline justify-between gap-4 text-[13px]">
              <dt className="shrink-0">
                <kbd className="rounded border border-line bg-ink-850 px-1.5 py-0.5 font-mono text-[11.5px] text-fg">{k}</kbd>
              </dt>
              <dd className="text-right text-fg-muted">{d}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
