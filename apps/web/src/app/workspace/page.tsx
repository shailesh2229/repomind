import type { Metadata } from "next";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace/Workspace";

export const metadata: Metadata = {
  title: "Workspace",
  description: "Ask questions about a GitHub repository and inspect the exact lines behind each answer.",
};

function WorkspaceSkeleton() {
  return (
    <div className="flex h-dvh flex-col bg-ink-950" aria-busy="true" aria-label="Loading workspace">
      <div className="h-14 border-b border-line bg-ink-900/80" />
      <div className="grid flex-1 grid-cols-1 lg:grid-cols-[260px_1fr_1.05fr]">
        <div className="hidden space-y-2 border-r border-line p-4 lg:block">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="skeleton h-5 rounded" style={{ width: `${60 + ((i * 17) % 35)}%` }} />
          ))}
        </div>
        <div className="border-r border-line p-6">
          <div className="skeleton mx-auto mt-10 h-12 w-12 rounded-2xl" />
          <div className="skeleton mx-auto mt-5 h-5 w-56 rounded" />
        </div>
        <div className="hidden space-y-2 p-4 lg:block">
          {Array.from({ length: 14 }).map((_, i) => (
            <div key={i} className="skeleton h-3.5 rounded" style={{ width: `${30 + ((i * 23) % 60)}%` }} />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function WorkspacePage() {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <Workspace />
    </Suspense>
  );
}
