"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  BookOpenText,
  CheckCircle2,
  ChevronDown,
  CircleSlash,
  Cpu,
  Database,
  EyeOff,
  FileSearch,
  FolderTree,
  GitBranch,
  GitCommitHorizontal,
  KeyRound,
  Layers,
  Link2,
  Lock,
  MessagesSquare,
  Network,
  PlugZap,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import AnimatedContent from "@/components/bits/AnimatedContent";
import SpotlightCard from "@/components/bits/SpotlightCard";
import { api, type Repo } from "@/lib/api";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-evidence">
      <span className="h-px w-6 bg-evidence/60" aria-hidden="true" />
      {children}
    </p>
  );
}

function SectionHead({ eyebrow, title, body, center }: { eyebrow: string; title: ReactNode; body?: ReactNode; center?: boolean }) {
  return (
    <AnimatedContent distance={24} duration={0.7} blur={6} className={cn("max-w-2xl", center && "mx-auto text-center")}>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 className="mt-4 text-balance text-3xl font-semibold tracking-[-0.03em] text-fg sm:text-[2.6rem] sm:leading-[1.08]">{title}</h2>
      {body && <p className="mt-4 text-pretty leading-relaxed text-fg-muted">{body}</p>}
    </AnimatedContent>
  );
}

/* ------------------------------------------------------------------ */
/* How it works                                                        */
/* ------------------------------------------------------------------ */

const INDEX_PATH = [
  { icon: GitBranch, title: "Resolve", body: "Branch → exact commit SHA, read through the GitHub API." },
  { icon: Ban, title: "Filter", body: "Skip secrets, binaries, dependencies, lockfiles, build output and oversized files." },
  { icon: FolderTree, title: "Parse & split", body: "Tree-sitter turns TypeScript and JavaScript into functions, classes and constants with their line ranges." },
  { icon: Layers, title: "Embed & publish", body: "Local embeddings into Postgres + pgvector, then the new revision goes live in one transaction." },
];
const ANSWER_PATH = [
  { icon: ScanSearch, title: "Retrieve", body: "Exact symbol, full-text and vector search run in parallel on one revision." },
  { icon: Network, title: "Fuse", body: "Reciprocal rank fusion merges the lists. Short constants used by top passages are added." },
  { icon: Sparkles, title: "Generate", body: "Direct answer first, every sentence tied to an evidence ID, streamed as it's written." },
  { icon: FileSearch, title: "Verify", body: "Unknown IDs are removed, links are rebuilt from stored metadata, and each claim is checked against its lines." },
];

function PathColumn({ label, title, steps, tone }: { label: string; title: string; steps: typeof INDEX_PATH; tone: "evidence" | "violet" }) {
  return (
    <div className="surface relative rounded-2xl p-6 sm:p-8">
      <p className={cn("font-mono text-[11px] uppercase tracking-[0.16em]", tone === "evidence" ? "text-evidence" : "text-violet")}>{label}</p>
      <h3 className="mt-2 text-xl font-semibold tracking-tight text-fg">{title}</h3>
      <AnimatedContent stagger={0.12} distance={18} duration={0.6} className="mt-7">
        <ol className="relative space-y-6">
          <span aria-hidden="true" className="absolute bottom-3 left-[17px] top-3 w-px bg-gradient-to-b from-line-strong via-line-strong to-transparent" />
          {steps.map((s, i) => (
            <li key={s.title} className="relative flex gap-4">
              <span
                className={cn(
                  "relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border bg-ink-850",
                  tone === "evidence" ? "border-evidence/30 text-evidence" : "border-violet/30 text-violet",
                )}
              >
                <s.icon className="h-4 w-4" />
              </span>
              <div className="pt-1">
                <p className="text-[15px] font-medium text-fg">
                  <span className="mr-2 font-mono text-xs text-fg-subtle">0{i + 1}</span>
                  {s.title}
                </p>
                <p className="mt-1 text-sm leading-relaxed text-fg-muted">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </AnimatedContent>
    </div>
  );
}

function FailureCard({ icon: Icon, title, body }: { icon: typeof RefreshCw; title: string; body: string }) {
  return (
    <div className="rounded-2xl border border-line bg-ink-900/50 p-5">
      <div className="flex items-center gap-2.5">
        <Icon className="h-4 w-4 text-limit" />
        <h3 className="text-sm font-medium text-fg">{title}</h3>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-fg-muted">{body}</p>
    </div>
  );
}

export function HowItWorks() {
  return (
    <section id="how" className="scroll-mt-20 py-24 sm:py-32">
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <SectionHead
          eyebrow="How it works"
          title={
            <>
              Two paths that meet at a <span className="font-serif text-[1.1em] font-normal italic">fixed revision.</span>
            </>
          }
          body="Indexing a commit and answering questions are separate paths. Questions keep using the last complete index while a new one is built, so a half-finished sync never changes your answers."
        />
        <div className="mt-14 grid gap-5 lg:grid-cols-2">
          <PathColumn label="A / index a revision" title="Turn a commit into evidence" steps={INDEX_PATH} tone="evidence" />
          <PathColumn label="B / answer a question" title="Answer only from that evidence" steps={ANSWER_PATH} tone="violet" />
        </div>
        <AnimatedContent stagger={0.1} distance={16} className="mt-5 grid gap-5 md:grid-cols-3">
          <FailureCard icon={RefreshCw} title="Sync only what changed" body="Files with the same Git blob reuse their chunks and embeddings, so re-indexing a new commit takes seconds." />
          <FailureCard icon={PlugZap} title="Model unavailable" body="Search and source browsing keep working, and answers fall back to a local model or a quote of the best lines." />
          <FailureCard icon={AlertTriangle} title="Sync fails" body="The previous revision stays active. You see the reason in the indexing history and can retry." />
        </AnimatedContent>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* AI capabilities                                                     */
/* ------------------------------------------------------------------ */

const FEATURES = [
  {
    icon: MessagesSquare,
    title: "Direct answers first",
    body: "Ask “what is MAX_DAYS_APART?” and the first sentence says 14, with the line it comes from. Detail follows only if it helps.",
    tag: "answer",
  },
  {
    icon: ScanSearch,
    title: "Hybrid retrieval",
    body: "Identifiers, plain-English concepts and meaning-level matches, fused by rank. Works for “rankMatches” and “how are matches scored”.",
    tag: "search",
  },
  {
    icon: RefreshCw,
    title: "Follow-ups that remember",
    body: "“What threshold does it use?” is searched together with your previous question, so “it” resolves to the right code.",
    tag: "context",
  },
  {
    icon: CircleSlash,
    title: "Says when it doesn’t know",
    body: "If the indexed code doesn’t contain the answer, RepoMind says so instead of guessing, and shows what it did find.",
    tag: "honesty",
  },
  {
    icon: Cpu,
    title: "Your choice of model",
    body: "Claude when an Anthropic key is configured, a local Qwen2.5-Coder model on Apple Silicon, or a no-model extractive mode.",
    tag: "models",
  },
  {
    icon: BookOpenText,
    title: "Inspect every answer",
    body: "See each retrieved passage, which search found it, its fused score, which citations were accepted, and why any were rejected.",
    tag: "evidence",
  },
];

export function Capabilities() {
  return (
    <section id="capabilities" className="scroll-mt-20 py-24 sm:py-28">
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <SectionHead
          eyebrow="AI capabilities"
          title="Built to make one answer trustworthy."
          body="Retrieval, generation and verification are separate steps, so you can see where an answer came from and where it might be wrong."
        />
        <AnimatedContent stagger={0.08} distance={20} className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <SpotlightCard
              key={f.title}
              spotlightColor="rgba(94, 230, 208, 0.22)"
              spotlightSize={320}
              intensity={0.5}
              borderGlow={0.7}
              className="h-full rounded-2xl !bg-ink-900/70 p-6"
            >
              <div className="flex items-center justify-between">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-line-strong bg-ink-800 text-evidence">
                  <f.icon className="h-[18px] w-[18px]" />
                </span>
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-fg-subtle">{f.tag}</span>
              </div>
              <h3 className="mt-5 text-[17px] font-medium tracking-tight text-fg">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-fg-muted">{f.body}</p>
            </SpotlightCard>
          ))}
        </AnimatedContent>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Citation verification                                               */
/* ------------------------------------------------------------------ */

const CC = "https://github.com/shailesh2229/campus-connect/blob/708d3a082928b9a4a210f44948987a0b889f1350";

export function Evidence() {
  return (
    <section id="evidence" className="scroll-mt-20 border-y border-line bg-ink-900/30 py-24 sm:py-32">
      <div className="mx-auto grid max-w-6xl gap-14 px-5 sm:px-8 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
        <div>
          <SectionHead
            eyebrow="Citation verification"
            title={
              <>
                A valid link isn&apos;t a verified claim. <span className="text-fg-muted">RepoMind checks both.</span>
              </>
            }
            body="Each passage sent to the model gets an evidence ID. Citations to IDs that weren't retrieved are removed. Links are rebuilt from stored path and line metadata, never from model text. Then each claim is compared with the lines it cites: identifiers, numbers and terms have to be there."
          />
          <AnimatedContent distance={16} delay={0.1} className="mt-10 space-y-3">
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-fg-subtle">Every link is pinned to a commit</p>
            <div className="overflow-x-auto rounded-xl border border-line bg-ink-950 px-4 py-3.5 font-mono text-[12.5px] text-fg-muted scrollbar-thin">
              github.com/<span className="text-fg">{"{owner}"}</span>/<span className="text-fg">{"{repo}"}</span>/blob/
              <span className="text-evidence">{"{commit}"}</span>/<span className="text-fg">{"{path}"}</span>#L
              <span className="text-evidence">{"{from}"}</span>-L<span className="text-evidence">{"{to}"}</span>
            </div>
            <p className="text-sm text-fg-subtle">Old answers keep pointing at the code they were based on, even after new syncs.</p>
          </AnimatedContent>
        </div>

        <AnimatedContent distance={30} duration={0.8} className="space-y-4">
          <p className="text-xs text-fg-subtle">Real results from the Campus Connect index:</p>
          <div className="overflow-hidden rounded-2xl border border-line-strong bg-ink-900">
            <div className="border-b border-line px-5 py-3">
              <p className="text-sm text-fg">“What is the value of MAX_DAYS_APART in matching.ts?”</p>
            </div>
            <div className="space-y-3 px-5 py-4">
              <p className="text-[14px] text-fg/90">
                <code className="rounded bg-white/[0.06] px-1 font-mono text-[0.9em]">MAX_DAYS_APART</code> is 14{" "}
                <span className="rounded border border-evidence/30 bg-evidence/10 px-1 font-mono text-[10.5px] text-evidence">E1</span>
              </p>
              <a
                href={`${CC}/src/lib/matching.ts#L51`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-3 rounded-lg border border-line bg-ink-950 px-3 py-2 font-mono text-[12px] hover:border-line-strong"
              >
                <span className="text-fg-subtle">51</span>
                <span className="text-fg-muted">
                  export const MAX_DAYS_APART = <span className="text-evidence">14</span>;
                </span>
                <span className="ml-auto inline-flex items-center gap-2 text-[10.5px]">
                  <span className="inline-flex items-center gap-1 text-fg-muted">
                    <Link2 className="h-3 w-3" /> link valid
                  </span>
                  <span className="inline-flex items-center gap-1 text-evidence">
                    <CheckCircle2 className="h-3 w-3" /> claim found
                  </span>
                </span>
              </a>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-limit/30 bg-ink-900">
            <div className="border-b border-line px-5 py-3">
              <p className="text-sm text-fg">Follow-up: “What threshold does it use?” (answered by a small local model)</p>
            </div>
            <div className="space-y-3 px-5 py-4">
              <p className="text-[14px] text-fg/90">
                It uses a threshold of 0.45{" "}
                <span className="rounded border border-limit/40 bg-limit-soft px-1 font-mono text-[10.5px] text-limit">E5</span>
              </p>
              <div className="flex items-center gap-3 rounded-lg border border-line bg-ink-950 px-3 py-2 font-mono text-[12px]">
                <span className="truncate text-fg-muted">src/lib/queries.ts · L86–102 · findMatches</span>
                <span className="ml-auto inline-flex shrink-0 items-center gap-2 text-[10.5px]">
                  <span className="inline-flex items-center gap-1 text-fg-muted">
                    <Link2 className="h-3 w-3" /> link valid
                  </span>
                  <span className="inline-flex items-center gap-1 text-limit">
                    <XCircle className="h-3 w-3" /> 0.45 not in lines
                  </span>
                </span>
              </div>
              <p className="text-[12.5px] leading-relaxed text-fg-subtle">
                The link works, but the cited lines don&apos;t contain 0.45, so the answer is flagged <span className="text-limit">unverified</span>. With retrieval
                that adds short constants, the same question now cites <code className="font-mono">MATCH_THRESHOLD = 0.2</code>.
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-ink-900/60 p-5">
            <div className="flex items-start gap-3">
              <CircleSlash className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />
              <div>
                <p className="text-sm font-medium text-fg">“Does the app send SMS notifications?”</p>
                <p className="mt-1 text-sm leading-relaxed text-fg-muted">I couldn&apos;t find this in the indexed code. No guess, no made-up file.</p>
              </div>
            </div>
          </div>
        </AnimatedContent>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Supported languages                                                 */
/* ------------------------------------------------------------------ */

const LANGS = [
  { name: "TypeScript", ext: ".ts .mts .cts", level: "symbols" },
  { name: "TSX / React", ext: ".tsx", level: "symbols" },
  { name: "JavaScript", ext: ".js .jsx .mjs .cjs", level: "symbols" },
  { name: "Markdown", ext: ".md .mdx", level: "sections" },
  { name: "Python", ext: ".py", level: "text" },
  { name: "JSON / YAML / TOML", ext: "config", level: "text" },
  { name: "SQL / Prisma / GraphQL", ext: "schemas", level: "text" },
  { name: "CSS / HTML / Shell", ext: "other", level: "text" },
];

export function Languages() {
  return (
    <section id="languages" className="scroll-mt-20 py-24 sm:py-28">
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <SectionHead
          eyebrow="Supported languages"
          title="Deepest for TypeScript and JavaScript."
          body="Symbol-aware languages are split into real functions, classes, types and constants with Tree-sitter. Markdown splits by heading. Everything else is indexed in overlapping line windows, so it's still searchable and citeable."
        />
        <AnimatedContent stagger={0.05} distance={14} className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {LANGS.map((l) => (
            <div key={l.name} className="rounded-xl border border-line bg-ink-900/50 p-4">
              <div className="flex items-center justify-between">
                <p className="text-[14px] font-medium text-fg">{l.name}</p>
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 font-mono text-[10px]",
                    l.level === "symbols" ? "bg-evidence/15 text-evidence" : l.level === "sections" ? "bg-violet/15 text-violet" : "bg-white/[0.06] text-fg-subtle",
                  )}
                >
                  {l.level}
                </span>
              </div>
              <p className="mt-1 font-mono text-[11.5px] text-fg-subtle">{l.ext}</p>
            </div>
          ))}
        </AnimatedContent>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Example repositories                                                */
/* ------------------------------------------------------------------ */

const EXAMPLES = [
  { name: "shailesh2229/campus-connect", body: "Full-stack Next.js campus app: lost & found matching, chat, notifications. The default demo.", q: "How are lost and found items matched?" },
  { name: "vercel/ms", body: "Tiny time-conversion utility. Good for “what does ms('2h') return?”.", q: null },
  { name: "lukeed/clsx", body: "A 200-byte className helper. Ask how nested arrays and objects are flattened.", q: null },
  { name: "sindresorhus/is-plain-obj", body: "One function, many edge cases. Ask what counts as a plain object.", q: null },
];

export function ExampleRepos() {
  const [indexed, setIndexed] = useState<Repo[]>([]);
  useEffect(() => {
    api.repos().then(setIndexed).catch(() => {});
  }, []);
  return (
    <section id="examples" className="scroll-mt-20 border-y border-line bg-ink-900/30 py-24 sm:py-28">
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <SectionHead eyebrow="Example repositories" title="Start with one of these." body="Each opens the import preview: branch, commit, the files that will be read and the ones that won't." />
        <AnimatedContent stagger={0.07} distance={16} className="mt-10 grid gap-4 md:grid-cols-2">
          {EXAMPLES.map((e) => {
            const ready = indexed.find((r) => r.full_name.toLowerCase() === e.name && r.active_revision);
            return (
              <div key={e.name} className="flex flex-col rounded-2xl border border-line bg-ink-900/60 p-5">
                <div className="flex items-center gap-2">
                  <p className="font-mono text-[14px] text-fg">{e.name}</p>
                  {ready && <span className="rounded-full border border-evidence/30 px-1.5 py-0.5 text-[10px] text-evidence">indexed</span>}
                </div>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-fg-muted">{e.body}</p>
                <div className="mt-4 flex gap-3 text-[13px]">
                  {ready ? (
                    <Link
                      href={`/workspace?repo=${e.name}${e.q ? `&q=${encodeURIComponent(e.q)}` : ""}`}
                      className="inline-flex items-center gap-1 font-medium text-evidence hover:underline"
                    >
                      Ask questions <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  ) : (
                    <Link href={`/import?url=${e.name}`} className="inline-flex items-center gap-1 font-medium text-evidence hover:underline">
                      Index it <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  )}
                  <a href={`https://github.com/${e.name}`} target="_blank" rel="noreferrer" className="text-fg-subtle hover:text-fg">
                    View on GitHub
                  </a>
                </div>
              </div>
            );
          })}
        </AnimatedContent>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Privacy & security                                                  */
/* ------------------------------------------------------------------ */

const PRIVACY = [
  { icon: EyeOff, title: "Secrets never leave the repo", body: ".env files, private keys and credential files are filtered out before download, so they are never stored, embedded or sent to a model." },
  { icon: Lock, title: "Read-only", body: "RepoMind reads public repositories through the GitHub API and a commit archive. It never writes to GitHub and never runs your code." },
  { icon: Database, title: "Embeddings stay local", body: "Embeddings are computed on the server with an open model (bge-small). Only the passages retrieved for a question go to the answer model." },
  { icon: KeyRound, title: "Your conversations are yours", body: "Conversations are scoped to an anonymous browser ID. Other visitors can't list or open them." },
  { icon: Trash2, title: "Delete anytime", body: "Repositories you imported can be deleted from the dashboard, which removes their index and conversations." },
  { icon: ShieldCheck, title: "Guardrails", body: "Per-visitor rate limits, question length limits, file size and count limits, and prompts that treat code as data, not instructions." },
];

export function Privacy() {
  return (
    <section id="privacy" className="scroll-mt-20 py-24 sm:py-28">
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <SectionHead eyebrow="Privacy & security" title="Careful with code by default." />
        <AnimatedContent stagger={0.06} distance={14} className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {PRIVACY.map((p) => (
            <div key={p.title} className="rounded-2xl border border-line bg-ink-900/50 p-5">
              <p.icon className="h-4 w-4 text-evidence" />
              <h3 className="mt-3 text-[15px] font-medium text-fg">{p.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-fg-muted">{p.body}</p>
            </div>
          ))}
        </AnimatedContent>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* FAQ                                                                 */
/* ------------------------------------------------------------------ */

const FAQS = [
  {
    q: "Which repositories can I index?",
    a: "Any public GitHub repository, up to 2,000 supported files and 200 KB per file. Private repositories need GitHub sign-in, which isn't available in the beta yet.",
  },
  {
    q: "Which model writes the answers?",
    a: "Claude (claude-opus-5-6) when the server has Anthropic credentials. Without them, a local Qwen2.5-Coder 3B model on Apple Silicon, or an extractive mode that quotes the best-matching lines. You can switch in the chat box.",
  },
  {
    q: "How do I know an answer is right?",
    a: "Click any citation to see the exact lines, or open them on GitHub at the pinned commit. The Evidence tab shows whether each claim's identifiers and numbers actually appear in the lines it cites. That check is lexical, so read the code for anything important.",
  },
  {
    q: "What happens when the code changes?",
    a: "Press Sync. RepoMind resolves the newest commit, reuses chunks for unchanged files, embeds only what changed, then switches the active revision in one step. Old conversations stay pinned to the commit they asked about.",
  },
  {
    q: "Does it cost anything?",
    a: "Indexing uses a local embedding model, so it's free. Answers with the local model are free too. Claude answers are billed per token; the dashboard shows tokens and estimated cost.",
  },
  {
    q: "Is my code used for training?",
    a: "RepoMind doesn't train models. Passages retrieved for a question are sent to the selected answer model and nothing else.",
  },
];

export function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" className="scroll-mt-20 border-t border-line py-24 sm:py-28">
      <div className="mx-auto max-w-3xl px-5 sm:px-8">
        <SectionHead center eyebrow="FAQ" title="Questions, answered." />
        <ul className="mt-10 divide-y divide-line rounded-2xl border border-line bg-ink-900/40">
          {FAQS.map((f, i) => (
            <li key={f.q}>
              <h3>
                <button
                  type="button"
                  onClick={() => setOpen(open === i ? null : i)}
                  aria-expanded={open === i}
                  aria-controls={`faq-${i}`}
                  className="flex w-full items-center gap-3 px-5 py-4 text-left text-[15px] text-fg"
                >
                  {f.q}
                  <ChevronDown className={cn("ml-auto h-4 w-4 shrink-0 text-fg-subtle transition-transform", open === i && "rotate-180")} />
                </button>
              </h3>
              <div id={`faq-${i}`} hidden={open !== i} className="px-5 pb-5 text-sm leading-relaxed text-fg-muted">
                {f.a}
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-12 text-center">
          <Link
            href="/workspace"
            className="inline-flex h-11 items-center gap-2 rounded-full bg-evidence px-5 text-[14px] font-medium text-ink-950 transition-colors hover:bg-[#7ff0dd]"
          >
            <GitCommitHorizontal className="h-4 w-4" /> Ask the Campus Connect demo
          </Link>
        </div>
      </div>
    </section>
  );
}
