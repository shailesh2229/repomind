import type { Metadata } from "next";
import { Suspense } from "react";
import { ImportWizard } from "@/components/import/ImportWizard";
import { AppHeader } from "@/components/site/AppHeader";

export const metadata: Metadata = { title: "Import a repository" };

export default function ImportPage() {
  return (
    <>
      <AppHeader />
      <Suspense fallback={<div className="mx-auto mt-16 h-64 max-w-3xl animate-pulse rounded-2xl bg-ink-900" />}>
        <ImportWizard />
      </Suspense>
    </>
  );
}
