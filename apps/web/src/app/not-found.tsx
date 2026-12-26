import Link from "next/link";
import { LogoMark } from "@/components/site/Logo";

export default function NotFound() {
  return (
    <main id="main" className="flex flex-1 flex-col items-center justify-center px-6 py-24 text-center">
      <LogoMark className="h-10 w-10" />
      <p className="mt-6 font-mono text-sm text-evidence">404 · insufficient evidence</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-fg">This page isn&apos;t in the index.</h1>
      <p className="mt-3 max-w-sm text-sm text-fg-muted">We looked, and there&apos;s nothing at this address. We won&apos;t make something up.</p>
      <div className="mt-8 flex gap-3">
        <Link href="/" className="rounded-full border border-line-strong px-5 py-2.5 text-sm text-fg hover:border-white/25">Home</Link>
        <Link href="/workspace" className="rounded-full bg-evidence px-5 py-2.5 text-sm font-medium text-ink-950 hover:bg-[#7ff0dd]">Open the demo</Link>
      </div>
    </main>
  );
}
