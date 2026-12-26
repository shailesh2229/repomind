"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight, GitCommitHorizontal, GitFork, KeyRound, ShieldCheck } from "lucide-react";
import DecryptedText from "@/components/bits/DecryptedText";
import ShinyText from "@/components/bits/ShinyText";
import { LivePreview } from "./LivePreview";

const GH = /^(?:https?:\/\/)?(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+?(?:\.git)?(?:\/.*)?$|^[\w.-]+\/[\w.-]+$/;

// WebGL background: client-only, sized behind content, static gradient fallback underneath.
const Threads = dynamic(() => import("@/components/bits/Threads"), { ssr: false });

function useIsNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const set = () => setNarrow(mq.matches);
    set();
    mq.addEventListener("change", set);
    return () => mq.removeEventListener("change", set);
  }, []);
  return narrow;
}

export function Hero() {
  const narrow = useIsNarrow();
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [touched, setTouched] = useState(false);
  const valid = GH.test(url.trim());

  return (
    <section className="relative isolate overflow-hidden pt-28 sm:pt-32">
      {/* static fallback (also what reduced-motion / no-WebGL users see) */}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-20"
        style={{
          background:
            "radial-gradient(60% 50% at 50% 0%, rgb(94 230 208 / 0.10) 0%, transparent 70%), radial-gradient(40% 40% at 85% 20%, rgb(167 139 250 / 0.07) 0%, transparent 70%)",
        }}
      />
      <div aria-hidden="true" className="absolute inset-x-0 top-0 -z-10 h-[640px] opacity-70 [mask-image:linear-gradient(to_bottom,black_40%,transparent)]">
        <Threads
          color="#5ee6d0"
          accentColor="#a78bfa"
          amplitude={narrow ? 1.1 : 1.6}
          distance={0.35}
          lineCount={narrow ? 36 : 70}
          thickness={0.55}
          speed={0.35}
          angle={18}
          brightness={1.1}
          opacity={0.55}
          enableMouseInteraction={!narrow}
          parting={0.4}
        />
      </div>
      <div aria-hidden="true" className="grid-bg absolute inset-0 -z-10 opacity-40 [mask-image:radial-gradient(70%_60%_at_50%_30%,black,transparent)]" />

      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <Link
            href="/#faq"
            className="inline-flex items-center gap-2 rounded-full border border-line-strong bg-ink-900/70 py-1 pl-1 pr-3 text-xs backdrop-blur transition-colors hover:border-evidence/40"
          >
            <span className="rounded-full bg-evidence-soft px-2 py-0.5 font-mono text-[11px] text-evidence">Public Beta</span>
            <ShinyText text="Free for public GitHub repositories" color="#9aa5b4" shineColor="#ffffff" speed={3.2} className="text-xs" />
          </Link>

          <h1 className="mt-7 text-balance text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.035em] text-gradient sm:text-6xl md:text-7xl">
            Answers about your code,{" "}
            <span className="font-serif text-[1.08em] font-normal italic tracking-[-0.01em] text-fg">
              <DecryptedText
                text="with the receipts."
                animateOn="view"
                sequential
                revealDirection="start"
                speed={38}
                characters="{}[]()<>/=;:#$_01"
                className="text-fg"
                encryptedClassName="text-evidence"
              />
            </span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-pretty text-base leading-relaxed text-fg-muted sm:text-lg">
            RepoMind indexes a GitHub repository at a fixed commit and answers questions with links to the exact
            lines behind each claim. When the code doesn&apos;t say, neither does RepoMind.
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setTouched(true);
              if (valid) router.push(`/import?url=${encodeURIComponent(url.trim())}`);
            }}
            className="mx-auto mt-9 max-w-xl"
          >
            <div className="flex items-center gap-2 rounded-full border border-line-strong bg-ink-900/80 p-1.5 pl-4 backdrop-blur transition-colors focus-within:border-evidence/50">
              <GitFork className="h-4 w-4 shrink-0 text-fg-subtle" />
              <label htmlFor="hero-url" className="sr-only">
                GitHub repository URL
              </label>
              <input
                id="hero-url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onBlur={() => setTouched(!!url)}
                placeholder="github.com/owner/repo"
                aria-invalid={touched && !valid}
                aria-describedby="hero-url-help"
                className="h-10 min-w-0 flex-1 bg-transparent font-mono text-[14px] text-fg placeholder:text-fg-subtle focus:outline-none"
              />
              <button
                type="submit"
                className="group inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-evidence px-4 text-[14px] font-medium text-ink-950 shadow-[0_0_0_1px_rgb(94_230_208/0.4),0_10px_40px_-10px_rgb(94_230_208/0.6)] transition-colors hover:bg-[#7ff0dd]"
              >
                Index it
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </button>
            </div>
            <p id="hero-url-help" className={touched && url && !valid ? "mt-2 text-xs text-danger" : "mt-2 text-xs text-fg-subtle"}>
              {touched && url && !valid ? (
                "Paste a github.com URL or owner/repo."
              ) : (
                <>
                  Any public repository. Or{" "}
                  <Link href="/workspace" className="text-fg-muted underline decoration-line-strong underline-offset-4 hover:text-fg">
                    ask the Campus Connect demo
                  </Link>{" "}
                  right now.
                </>
              )}
            </p>
          </form>

          <ul className="mt-7 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-fg-subtle">
            <li className="inline-flex items-center gap-1.5">
              <KeyRound className="h-3.5 w-3.5" /> No sign-in needed
            </li>
            <li className="inline-flex items-center gap-1.5">
              <GitCommitHorizontal className="h-3.5 w-3.5" /> Every answer pinned to a commit
            </li>
            <li className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" /> Read-only, never runs your code
            </li>
          </ul>
        </div>

        <div className="relative mx-auto mt-16 max-w-5xl pb-8 sm:mt-20">
          <div aria-hidden="true" className="absolute -inset-x-10 -top-10 bottom-0 -z-10 rounded-[40px] bg-evidence/5 blur-3xl" />
          <LivePreview />
        </div>
      </div>
    </section>
  );
}
