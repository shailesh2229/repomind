import type { Metadata } from "next";
import { Suspense } from "react";
import { ArchitectureMap } from "@/components/graph/ArchitectureMap";
import { AppHeader } from "@/components/site/AppHeader";

export const metadata: Metadata = {
  title: "Architecture map",
  description: "An interactive map of a repository's files and the imports between them, built from parsed source.",
};

export default function ArchitecturePage() {
  return (
    <>
      <AppHeader />
      <Suspense fallback={<div className="mx-auto mt-10 h-96 w-full max-w-6xl skeleton rounded-xl" aria-busy="true" />}>
        <ArchitectureMap />
      </Suspense>
    </>
  );
}
