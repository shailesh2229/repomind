"use client";

import { useEffect, useMemo, useRef } from "react";
import { highlightLines } from "@/lib/highlight";
import { cn } from "@/lib/utils";

export interface LineRange {
  from: number;
  to: number;
}

interface Props {
  content: string;
  language: string;
  highlight?: LineRange | null;
  /** changes whenever the same range should be re-scrolled into view */
  focusKey?: string | number;
  className?: string;
  wrap?: boolean;
  fontSize?: number;
  /** text to mark (find in file); the current match line is scrolled into view */
  find?: string;
  findIndex?: number;
  onFindCount?: (n: number) => void;
  /** user-selected line range (click a line number, shift-click to extend) */
  selection?: LineRange | null;
  onSelect?: (r: LineRange | null) => void;
}

export function CodeView({
  content,
  language,
  highlight,
  focusKey,
  className,
  wrap = false,
  fontSize = 12.5,
  find = "",
  findIndex = 0,
  onFindCount,
  selection,
  onSelect,
}: Props) {
  const lines = useMemo(() => highlightLines(content, language), [content, language]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const anchor = useRef<number | null>(null);

  const matches = useMemo(() => {
    if (!find) return [] as number[];
    const needle = find.toLowerCase();
    const out: number[] = [];
    content.split("\n").forEach((l, i) => {
      if (l.toLowerCase().includes(needle)) out.push(i + 1);
    });
    return out;
  }, [content, find]);

  useEffect(() => {
    onFindCount?.(matches.length);
  }, [matches.length, onFindCount]);

  const scrollToLine = (n: number, smooth = true) => {
    const el = scrollRef.current;
    const row = el?.querySelector<HTMLElement>(`[data-line="${n}"]`);
    if (!el || !row) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: Math.max(0, row.offsetTop - el.clientHeight * 0.25), behavior: reduce || !smooth ? "auto" : "smooth" });
  };

  useEffect(() => {
    if (!highlight) {
      scrollRef.current?.scrollTo({ top: 0 });
      return;
    }
    scrollToLine(highlight.from);
  }, [highlight, focusKey, content]);

  const current = matches.length ? matches[((findIndex % matches.length) + matches.length) % matches.length] : null;
  useEffect(() => {
    if (current) scrollToLine(current, false);
  }, [current]);

  const mark = (text: string) => {
    if (!find) return text;
    const lower = text.toLowerCase();
    const needle = find.toLowerCase();
    const parts: React.ReactNode[] = [];
    let i = 0;
    let k = 0;
    while (true) {
      const j = lower.indexOf(needle, i);
      if (j === -1) break;
      parts.push(text.slice(i, j));
      parts.push(
        <mark key={k++} className="rounded-sm bg-limit/30 text-fg">
          {text.slice(j, j + needle.length)}
        </mark>,
      );
      i = j + needle.length;
    }
    parts.push(text.slice(i));
    return parts;
  };

  return (
    <div
      ref={scrollRef}
      className={cn("relative overflow-auto py-3 font-mono leading-[1.75] scrollbar-thin", className)}
      style={{ fontSize }}
      tabIndex={0}
      aria-label="Source code"
    >
      <table className={cn("border-collapse", wrap ? "w-full table-fixed" : "min-w-full")}>
        <colgroup>
          <col style={{ width: "3.5rem" }} />
          <col />
        </colgroup>
        <tbody>
          {lines.map((toks, i) => {
            const n = i + 1;
            const hit = !!highlight && n >= highlight.from && n <= highlight.to;
            const sel = !!selection && n >= selection.from && n <= selection.to;
            const first = hit && n === highlight!.from;
            const isCurrent = current === n;
            return (
              <tr key={n} data-line={n} className={cn("transition-colors duration-300", hit && "bg-evidence/[0.08]", sel && "bg-violet/[0.12]", isCurrent && "bg-limit/[0.08]")}>
                <td
                  className={cn(
                    "sticky left-0 cursor-pointer select-none pr-4 pl-3 text-right align-top tabular-nums hover:text-fg",
                    hit ? "bg-[#0c1c1e] text-evidence shadow-[inset_2px_0_0_#5ee6d0]" : sel ? "bg-[#17142a] text-violet" : "bg-ink-900 text-fg-subtle/55",
                  )}
                  onClick={(e) => {
                    if (!onSelect) return;
                    if (e.shiftKey && anchor.current) {
                      onSelect({ from: Math.min(anchor.current, n), to: Math.max(anchor.current, n) });
                    } else if (selection && selection.from === n && selection.to === n) {
                      anchor.current = null;
                      onSelect(null);
                    } else {
                      anchor.current = n;
                      onSelect({ from: n, to: n });
                    }
                  }}
                  title="Click to select, shift-click to extend"
                >
                  {n}
                </td>
                <td className={cn("pr-6 align-top text-fg/90", wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre")}>
                  {first && <span className="sr-only">Cited lines start here. </span>}
                  {toks.length === 0
                    ? " "
                    : toks.map((t, j) => (
                        <span key={j} className={t.c}>
                          {find ? mark(t.t) : t.t}
                        </span>
                      ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
