"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Logo } from "./Logo";
import { API_BASE } from "@/lib/api";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/dashboard", label: "Repositories" },
  { href: "/import", label: "Import" },
  { href: "/workspace", label: "Workspace" },
  { href: "/architecture", label: "Architecture" },
];

export function AppHeader() {
  const path = usePathname();
  const [online, setOnline] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const check = () =>
      fetch(`${API_BASE}/health`)
        .then((r) => live && setOnline(r.ok))
        .catch(() => live && setOnline(false));
    check();
    const t = setInterval(check, 15000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-ink-950/80 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-5 sm:px-8">
        <Logo />
        <nav aria-label="App" className="hidden items-center gap-1 sm:flex">
          {TABS.map((t) => {
            const active = path === t.href;
            return (
              <Link
                key={t.href}
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "rounded-md px-3 py-1.5 text-[13px] transition-colors",
                  active ? "bg-white/[0.06] text-fg" : "text-fg-muted hover:text-fg",
                )}
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px]",
              online === false ? "border-danger/30 bg-danger/10 text-danger" : "border-line text-fg-muted",
            )}
            role="status"
            title={online === false ? `Can't reach ${API_BASE}` : "Backend reachable"}
          >
            <span className={cn("h-1.5 w-1.5 rounded-full", online === null ? "bg-fg-subtle" : online ? "bg-evidence" : "bg-danger")} aria-hidden="true" />
            <span className="hidden sm:inline">{online === false ? "API offline" : online ? "Live API" : "Connecting"}</span>
            <span className="sr-only sm:hidden">{online === false ? "API offline" : "Live API"}</span>
          </span>
          <Link
            href="/import"
            aria-label="Import a repository"
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-fg px-3.5 text-[13px] font-medium text-ink-950 transition-colors hover:bg-white"
          >
            <Plus className="h-3.5 w-3.5" /> Import
          </Link>
        </div>
      </div>
      <nav aria-label="App" className="flex gap-1 overflow-x-auto border-t border-line px-3 py-1.5 sm:hidden">
        {TABS.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            aria-current={path === t.href ? "page" : undefined}
            className={cn(
              "shrink-0 rounded-md px-3 py-1.5 text-[13px]",
              path === t.href ? "bg-white/[0.06] text-fg" : "text-fg-muted",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
