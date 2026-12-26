import Link from "next/link";
import { cn } from "@/lib/utils";

/** RepoMind mark: a bracket pair holding a highlighted line, i.e. "cited code". */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("h-7 w-7", className)}>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="#0f141b" stroke="rgb(255 255 255 / 0.12)" />
      <path d="M11 9 L7.5 9 L7.5 23 L11 23" fill="none" stroke="#9aa5b4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21 9 L24.5 9 L24.5 23 L21 23" fill="none" stroke="#9aa5b4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="11" y="12" width="10" height="2.4" rx="1.2" fill="#3a4453" />
      <rect x="11" y="15.4" width="10" height="2.4" rx="1.2" fill="#5ee6d0" />
      <rect x="11" y="18.8" width="6" height="2.4" rx="1.2" fill="#3a4453" />
    </svg>
  );
}

export function Logo({ className, href = "/" }: { className?: string; href?: string }) {
  return (
    <Link href={href} className={cn("group inline-flex items-center gap-2.5", className)} aria-label="RepoMind home">
      <LogoMark className="transition-transform duration-300 group-hover:rotate-[-6deg]" />
      <span className="text-[15px] font-semibold tracking-tight text-fg">
        Repo<span className="text-fg-muted">Mind</span>
      </span>
    </Link>
  );
}
