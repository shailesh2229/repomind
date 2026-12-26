"use client";

import { Fragment, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import type { Citation, Evidence } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * Small, safe Markdown renderer for answers (no HTML passthrough):
 * paragraphs, bullet and numbered lists, headings, fenced code, inline code, bold,
 * links, and evidence chips for [E1]-style citations.
 */

interface Props {
  text: string;
  citations?: Citation[];
  /** Retrieved passages, for the hover preview of each citation. */
  evidence?: Evidence[];
  onCite?: (id: string) => void;
  activeCite?: string | null;
  streaming?: boolean;
}

type Block =
  | { kind: "p"; text: string }
  | { kind: "h"; text: string }
  | { kind: "ul" | "ol"; items: string[] }
  | { kind: "code"; lang: string; text: string };

function parse(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^\s*```(\w*)/);
    if (fence) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push({ kind: "code", lang: fence[1], text: buf.join("\n") });
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = line.match(/^#{1,4}\s+(.*)/);
    if (h) {
      out.push({ kind: "h", text: h[1] });
      i++;
      continue;
    }
    if (/^\s*[-*•]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && (ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/).test(lines[i])) {
        items.push(lines[i].replace(ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/, ""));
        i++;
      }
      out.push({ kind: ordered ? "ol" : "ul", items });
      continue;
    }
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s*```/.test(lines[i]) && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]) && !/^#{1,4}\s/.test(lines[i]))
      buf.push(lines[i++]);
    out.push({ kind: "p", text: buf.join(" ") });
  }
  return out;
}

const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|\[(?:E\d+(?:\s*[,;]\s*E\d+)*)\]|\[[^\]]+\]\((?:https?:\/\/)[^)\s]+\))/g;

function Inline({ text, citations, evidence, onCite, activeCite }: { text: string } & Omit<Props, "text" | "streaming">) {
  const parts = text.split(INLINE);
  return (
    <>
      {parts.map((part, i) => {
        if (!part) return null;
        if (part.startsWith("`") && part.endsWith("`") && part.length > 1)
          return (
            <code key={i} className="rounded bg-white/[0.06] px-1 py-0.5 font-mono text-[0.88em] text-fg">
              {part.slice(1, -1)}
            </code>
          );
        if (part.startsWith("**") && part.endsWith("**")) return <strong key={i} className="font-semibold text-fg">{part.slice(2, -2)}</strong>;
        const cite = part.match(/^\[(E\d+(?:\s*[,;]\s*E\d+)*)\]$/);
        if (cite) {
          const ids = cite[1].split(/\s*[,;]\s*/);
          return (
            <Fragment key={i}>
              {ids.map((id) => {
                const c = citations?.find((x) => x.evidence_id === id);
                const ev = evidence?.find((x) => x.evidence_id === id);
                const where = c ?? ev;
                const unsupported = c && !c.supported;
                return (
                  <span key={id} className="group/cite relative inline-block">
                  <button
                    type="button"
                    onClick={() => onCite?.(id)}
                    className={cn(
                      "mx-0.5 inline-flex translate-y-[-1px] items-center rounded border px-1 font-mono text-[10.5px] leading-[1.45] transition-colors",
                      unsupported
                        ? "border-limit/40 bg-limit-soft text-limit hover:border-limit"
                        : "border-evidence/30 bg-evidence/10 text-evidence hover:border-evidence",
                      activeCite === id && "ring-1 ring-evidence",
                    )}
                    aria-label={`Evidence ${id}${where ? `, ${where.path} lines ${where.start_line} to ${where.end_line}` : ""}`}
                  >
                    {id}
                  </button>
                  {where && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none invisible absolute bottom-full left-1/2 z-40 mb-1.5 w-[min(20rem,80vw)] -translate-x-1/2 rounded-lg border border-line-strong bg-ink-850 p-2.5 text-left opacity-0 shadow-2xl transition-opacity duration-150 group-hover/cite:visible group-hover/cite:opacity-100 group-focus-within/cite:visible group-focus-within/cite:opacity-100"
                    >
                      <span className="flex items-center gap-2 font-mono text-[11px] text-fg-muted">
                        <span className="text-evidence">{id}</span>
                        <span className="truncate">{where.path}:{where.start_line}–{where.end_line}</span>
                      </span>
                      {c && (
                        <span className={cn("mt-1 block text-[10.5px]", unsupported ? "text-limit" : "text-evidence")}>
                          {c.link_valid ? "Link valid" : "Link invalid"} · {unsupported ? "claim not found in these lines" : "claim found in these lines"}
                        </span>
                      )}
                      {ev?.preview && (
                        <span className="mt-1.5 block max-h-32 overflow-hidden whitespace-pre rounded bg-ink-950 p-1.5 font-mono text-[10.5px] leading-[1.5] text-fg-muted">
                          {ev.preview.split("\n").slice(0, 7).map((line, k) => `${String(where.start_line + k).padStart(4)}  ${line}`).join("\n")}
                        </span>
                      )}
                      <span className="mt-1.5 block text-[10px] text-fg-subtle">Click to open in the source panel</span>
                    </span>
                  )}
                  </span>
                );
              })}
            </Fragment>
          );
        }
        const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
        if (link)
          return (
            <a key={i} href={link[2]} target="_blank" rel="noreferrer" className="text-evidence underline decoration-evidence/30 underline-offset-2 hover:decoration-evidence">
              {link[1]}
            </a>
          );
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="group relative my-3 overflow-hidden rounded-lg border border-line bg-ink-950">
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5 text-[10.5px] uppercase tracking-wider text-fg-subtle">
        <span>{lang || "code"}</span>
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard?.writeText(text).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
          className="inline-flex items-center gap-1 normal-case tracking-normal text-fg-subtle hover:text-fg"
          aria-label="Copy code"
        >
          {copied ? <Check className="h-3 w-3 text-evidence" /> : <Copy className="h-3 w-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto px-3 py-2.5 font-mono text-[12px] leading-relaxed text-fg/90 scrollbar-thin">{text}</pre>
    </div>
  );
}

export function Markdown({ text, citations, evidence, onCite, activeCite, streaming }: Props) {
  const blocks = parse(text);
  const shared = { citations, evidence, onCite, activeCite };
  const nodes: ReactNode[] = blocks.map((b, i) => {
    switch (b.kind) {
      case "code":
        return <CodeBlock key={i} lang={b.lang} text={b.text} />;
      case "h":
        return (
          <p key={i} className="mt-3 text-[13px] font-semibold text-fg">
            <Inline text={b.text} {...shared} />
          </p>
        );
      case "ul":
      case "ol": {
        const L = b.kind === "ul" ? "ul" : "ol";
        return (
          <L key={i} className={cn("my-2 space-y-1 pl-5", b.kind === "ul" ? "list-disc marker:text-fg-subtle" : "list-decimal marker:text-fg-subtle")}>
            {b.items.map((it, j) => (
              <li key={j}>
                <Inline text={it} {...shared} />
              </li>
            ))}
          </L>
        );
      }
      default:
        return (
          <p key={i} className="my-2 first:mt-0 last:mb-0">
            <Inline text={b.text} {...shared} />
          </p>
        );
    }
  });
  return (
    <div className="text-[14px] leading-relaxed text-fg/90">
      {nodes}
      {streaming && <span className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-evidence/70" aria-hidden="true" />}
    </div>
  );
}
