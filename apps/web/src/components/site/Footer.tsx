import Link from "next/link";
import { Logo } from "./Logo";
import { API_DOCS } from "@/lib/api";

export function Footer() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 sm:px-8 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div className="space-y-4">
          <Logo />
          <p className="max-w-xs text-sm leading-relaxed text-fg-subtle">
            Answers about a GitHub repository, pinned to one commit, with the exact lines behind every claim.
          </p>
        </div>
        <FooterCol
          title="Product"
          links={[
            ["/workspace", "Campus Connect demo"],
            ["/import", "Import a repository"],
            ["/dashboard", "Dashboard"],
          ]}
        />
        <FooterCol
          title="Learn"
          links={[
            ["/#how", "How it works"],
            ["/#evidence", "Citation verification"],
            ["/#privacy", "Privacy & security"],
            ["/#faq", "FAQ"],
          ]}
        />
        <FooterCol
          title="Developers"
          links={[
            [API_DOCS, "API reference"],
            ["https://github.com/shailesh2229/campus-connect", "Demo repository"],
            ["https://github.com/shailesh2229", "Developer on GitHub"],
          ]}
        />
      </div>
      <div className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-6 text-xs text-fg-subtle sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <p>RepoMind · Public Beta · a portfolio project by Shailesh Chaudhary</p>
          <p className="font-mono">FastAPI · Postgres + pgvector · Tree-sitter · Next.js</p>
        </div>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <h3 className="text-xs font-medium uppercase tracking-[0.14em] text-fg-subtle">{title}</h3>
      <ul className="mt-4 space-y-2.5">
        {links.map(([href, label]) => (
          <li key={label}>
            {href.startsWith("http") ? (
              <a href={href} target="_blank" rel="noreferrer" className="text-sm text-fg-muted transition-colors hover:text-fg">
                {label}
              </a>
            ) : (
              <Link href={href} className="text-sm text-fg-muted transition-colors hover:text-fg">
                {label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
