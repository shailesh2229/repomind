/**
 * Typed client for the RepoMind API (services/api).
 * Anonymous visitors get a random id in localStorage; the API scopes
 * conversations and imported repositories to it.
 */

export const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "") + "/api/v1";
export const API_DOCS = API_BASE.replace(/\/v1$/, "/docs");

export interface Revision {
  id: number;
  branch: string;
  commit_sha: string;
  commit_message: string | null;
  committed_at: string | null;
  status: string;
  file_count: number;
  chunk_count: number;
  line_count: number;
  languages: Record<string, number>;
  skipped: SkippedRow[];
  parser_version: string;
  embedding_model: string;
  published_at: string | null;
}

export interface SkippedRow {
  path: string;
  reason: string;
  detail: string | null;
  count: number;
}

export interface Job {
  id: number;
  kind: string;
  branch: string;
  commit_sha: string | null;
  status: "queued" | "running" | "done" | "failed" | "canceled";
  stage: string;
  stage_index: number;
  stages: string[];
  progress: number;
  counts: Record<string, number | boolean>;
  error: string | null;
  created_at: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface Repo {
  id: number;
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  html_url: string;
  default_branch: string;
  branch: string;
  visibility: string;
  is_demo: boolean;
  owned: boolean;
  active_revision: Revision | null;
  latest_job: Job | null;
  created_at: string;
}

export interface TreeFile {
  path: string;
  language: string;
  lines: number;
  size: number;
  parse_status: string;
}

export interface FileContent {
  path: string;
  language: string;
  lines: number;
  size: number;
  content: string;
  symbols: { name: string; kind: string; line: number }[];
  imports: string[];
  commit_sha: string;
  url: string;
}

export interface SearchResult {
  chunk_id: number;
  path: string;
  language: string;
  symbol: string | null;
  kind: string;
  start_line: number;
  end_line: number;
  score: number;
  ranks: Partial<Record<"exact" | "lexical" | "semantic" | "expansion", number>>;
  raw: Partial<Record<"exact" | "lexical" | "semantic" | "expansion", number>>;
  url: string;
  preview: string;
}

export interface Evidence extends SearchResult {
  evidence_id: string;
}

export interface Citation {
  evidence_id: string;
  chunk_id: number | null;
  path: string;
  start_line: number;
  end_line: number;
  url: string;
  link_valid: boolean;
  support: number;
  supported: boolean;
  claim: string;
  auto: boolean;
}

export interface Retrieval {
  query: string;
  rewritten: boolean;
  methods: string[];
  fusion: string;
  k: number;
  candidates_per_list: number;
  evidence: Evidence[];
  ms: number;
  unmatched_terms?: string[];
  decisive_missing?: string[];
}

export interface Validation {
  accepted: number;
  rejected: { evidence_id: string; reason: string; claim: string | null }[];
  supported: number;
  unsupported: number;
  links_valid: number;
  auto_cited: number;
  support_threshold: number;
  method: string;
  strong_retrieval: boolean;
  /** How the answer was produced: read from the parsed definition, reused, written by a model, or quoted passages. */
  path?: "direct" | "cache" | "model" | "extractive" | "absent";
  timings?: { retrieval_ms: number; first_token_ms: number | null; generation_ms: number };
  cached_from?: string;
}

export interface Message {
  id: string;
  thread_id: string;
  role: "user" | "assistant";
  content: string;
  status: "streaming" | "complete" | "incomplete" | "failed" | "canceled";
  answer_status: "answered" | "insufficient" | "unverified" | null;
  provider: string | null;
  model: string | null;
  error: string | null;
  retrieval: Retrieval | null;
  validation: Validation | null;
  followups: string[];
  duration_ms: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: number | null;
  feedback: "up" | "down" | null;
  created_at: string | null;
  citations: Citation[];
}

export interface Thread {
  id: string;
  repository_id: number;
  revision_id: number;
  title: string;
  created_at: string;
  updated_at: string;
  messages?: Message[];
}

export interface Provider {
  id: "anthropic" | "local" | "extractive";
  label: string;
  model: string;
  available: boolean;
  reason: string | null;
}

export interface Preview {
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  html_url: string;
  default_branch: string;
  branches: string[];
  branch: string;
  commit: { sha: string; message: string; committed_at: string | null };
  truncated: boolean;
  files: { path: string; language: string | null; size: number }[];
  file_limit: number;
  skipped: SkippedRow[];
  skipped_count: number;
  languages: Record<string, number>;
  estimate: { files: number; bytes: number; tokens: number; chunks: number; embedding_model: string; embedding_cost_usd: number; seconds: number };
  existing_repo_id: number | null;
}

export interface Graph {
  nodes: { id: string; language: string; lines: number; imported_by: number }[];
  edges: { source: string; target: string }[];
  external: Record<string, number>;
}

export interface RepoStats {
  usage: { kind: string; provider: string; input_tokens: number; output_tokens: number; cost_usd: number; events: number }[];
  recent_threads: { id: string; title: string; updated_at: string }[];
  chunks_by_kind: Record<string, number>;
}

export interface Usage {
  answers: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  avg_duration_ms: number;
  by_provider: Record<string, number>;
}

// ------------------------------------------------------------------ transport

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export function visitorId(): string {
  if (typeof window === "undefined") return "server-render";
  let id = localStorage.getItem("repomind.visitor");
  if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
    id = "v-" + (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^A-Za-z0-9-]/g, "");
    localStorage.setItem("repomind.visitor", id);
  }
  return id;
}

const TIMEOUT_MS = 20_000;

async function req<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(API_BASE + path, {
      ...rest,
      signal: rest.signal ?? ctrl.signal,
      headers: {
        "X-Visitor-Id": visitorId(),
        ...(json !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(rest.headers ?? {}),
      },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
  } catch {
    clearTimeout(timer);
    if (ctrl.signal.aborted) throw new ApiError(`The RepoMind API didn't respond within ${TIMEOUT_MS / 1000} s. It may be busy; try again.`, 0);
    throw new ApiError("Can't reach the RepoMind API. Is the backend running on " + API_BASE.replace("/api/v1", "") + "?", 0);
  }
  clearTimeout(timer);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const detail = (data as { detail?: unknown })?.detail;
    const msg = typeof detail === "string" ? detail : Array.isArray(detail) ? detail.map((d) => d.msg).join("; ") : `Request failed (${res.status})`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

const q = (params: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : "";
};

export const api = {
  providers: () => req<{ default: string; auto: Provider["id"]; providers: Provider[] }>("/providers"),
  repos: () => req<Repo[]>("/repos"),
  repo: (id: number) => req<Repo>(`/repos/${id}`),
  lookup: (owner: string, name: string) => req<Repo>(`/repos/lookup/${owner}/${name}`),
  preview: (url: string, branch?: string) => req<Preview>("/repos/preview", { method: "POST", json: { url, branch } }),
  importRepo: (url: string, branch?: string, excluded_paths: string[] = []) =>
    req<{ repo: Repo; job: Job }>("/repos", { method: "POST", json: { url, branch, excluded_paths } }),
  deleteRepo: (id: number) => req<void>(`/repos/${id}`, { method: "DELETE" }),
  sync: (id: number, branch?: string) => req<Job>(`/repos/${id}/sync`, { method: "POST", json: { branch } }),
  branches: (id: number) => req<{ branches: string[]; current: string; default: string }>(`/repos/${id}/branches`),
  jobs: (id: number) => req<Job[]>(`/repos/${id}/jobs`),
  cancelJob: (id: number) => req<Job>(`/jobs/${id}/cancel`, { method: "POST" }),
  tree: (id: number) => req<{ revision: Revision; files: TreeFile[]; skipped: SkippedRow[] }>(`/repos/${id}/tree`),
  file: (id: number, path: string) => req<FileContent>(`/repos/${id}/file${q({ path })}`),
  search: (id: number, query: string, opts: { language?: string; path?: string; limit?: number } = {}) =>
    req<{ results: SearchResult[] }>(`/repos/${id}/search${q({ q: query, ...opts })}`),
  graph: (id: number) => req<Graph>(`/repos/${id}/graph`),
  stats: (id: number) => req<RepoStats>(`/repos/${id}/stats`),
  usage: () => req<Usage>("/usage"),
  threads: (repository_id?: number) => req<Thread[]>(`/threads${q({ repository_id })}`),
  thread: (id: string) => req<Thread>(`/threads/${id}`),
  createThread: (repository_id: number) => req<Thread>("/threads", { method: "POST", json: { repository_id } }),
  renameThread: (id: string, title: string) => req<Thread>(`/threads/${id}`, { method: "PATCH", json: { title } }),
  deleteThread: (id: string) => req<void>(`/threads/${id}`, { method: "DELETE" }),
  exportUrl: (id: string) => `${API_BASE}/threads/${id}/export?visitor=${encodeURIComponent(visitorId())}`,
  ask: (threadId: string, content: string, provider?: string) =>
    req<{ user: Message; assistant: Message }>(`/threads/${threadId}/messages`, { method: "POST", json: { content, provider } }),
  regenerate: (messageId: string, provider?: string) =>
    req<{ assistant: Message; replaced: string }>(`/messages/${messageId}/regenerate`, { method: "POST", json: { provider } }),
  cancel: (messageId: string) => req<{ canceled: boolean }>(`/messages/${messageId}/cancel`, { method: "POST" }),
  feedback: (messageId: string, value: "up" | "down" | null) =>
    req<{ feedback: string | null }>(`/messages/${messageId}/feedback`, { method: "POST", json: { value } }),
};

// ------------------------------------------------------------------ streams

export type AnswerEvent =
  | { type: "status"; data: { stage: string; label: string; provider?: string; model?: string } }
  | { type: "retrieval"; data: Retrieval }
  | { type: "token"; data: { text: string } }
  | { type: "done"; data: Message }
  | { type: "error"; data: { message: string; message_obj?: Message } };

/** Subscribe to one answer's events. Reconnects with the last event id if the connection drops. */
export function streamAnswer(messageId: string, onEvent: (e: AnswerEvent) => void): () => void {
  let last = 0;
  let closed = false;
  let es: EventSource | null = null;
  let retries = 0;

  const open = () => {
    es = new EventSource(`${API_BASE}/messages/${messageId}/events?visitor=${encodeURIComponent(visitorId())}&after=${last}`);
    const handle = (type: AnswerEvent["type"]) => (ev: MessageEvent) => {
      if (ev.lastEventId) last = Number(ev.lastEventId) || last;
      retries = 0;
      onEvent({ type, data: JSON.parse(ev.data) } as AnswerEvent);
      if (type === "done" || type === "error") close();
    };
    (["status", "retrieval", "token", "done", "error"] as const).forEach((t) => es!.addEventListener(t, handle(t) as EventListener));
    es.onerror = () => {
      es?.close();
      if (closed) return;
      if (retries++ < 5) setTimeout(open, 600 * retries);
      else onEvent({ type: "error", data: { message: "Lost the connection to the answer stream." } });
    };
  };
  const close = () => {
    closed = true;
    es?.close();
  };
  open();
  return close;
}

export function streamJob(jobId: number, onJob: (j: Job) => void): () => void {
  const es = new EventSource(`${API_BASE}/jobs/${jobId}/events`);
  es.addEventListener("job", (ev) => {
    const j = JSON.parse((ev as MessageEvent).data) as Job;
    onJob(j);
    if (["done", "failed", "canceled"].includes(j.status)) es.close();
  });
  es.onerror = () => {
    // the server closes the stream when the job ends; poll once to get the final state
    es.close();
  };
  return () => es.close();
}

// ------------------------------------------------------------------ formatting

export const shortSha = (sha?: string | null) => (sha ? sha.slice(0, 7) : "");

export function timeAgo(iso?: string | null): string {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function formatCost(usd?: number | null): string {
  if (!usd) return "$0.00";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

export const LANGUAGE_LABEL: Record<string, string> = {
  typescript: "TypeScript",
  tsx: "TSX",
  javascript: "JavaScript",
  markdown: "Markdown",
  json: "JSON",
  css: "CSS",
  sql: "SQL",
  yaml: "YAML",
  python: "Python",
  shell: "Shell",
  html: "HTML",
  toml: "TOML",
  prisma: "Prisma",
  graphql: "GraphQL",
};

// ---------------------------------------------------------------- session cache
// A revision's file tree never changes, so it is cached per revision for the browser session.
// The demo repository is prefetched from the landing page so the workspace opens instantly.

export const sessionCache = {
  get<T>(key: string): T | null {
    try {
      const v = sessionStorage.getItem(`repomind.cache.${key}`);
      return v ? (JSON.parse(v) as T) : null;
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown) {
    try {
      sessionStorage.setItem(`repomind.cache.${key}`, JSON.stringify(value));
    } catch {
      /* storage full or disabled: caching is optional */
    }
  },
};

export type Tree = Awaited<ReturnType<typeof api.tree>>;

export async function treeFor(repoId: number, revisionId: number): Promise<Tree> {
  const key = `tree.${repoId}.${revisionId}`;
  const hit = sessionCache.get<Tree>(key);
  if (hit) return hit;
  const t = await api.tree(repoId);
  sessionCache.set(key, t);
  return t;
}

export async function prefetchDemo(): Promise<void> {
  const all = await api.repos();
  const demo = all.find((r) => r.is_demo);
  if (!demo) return;
  sessionCache.set("repo.demo", demo);
  if (demo.active_revision) await treeFor(demo.id, demo.active_revision.id);
}
