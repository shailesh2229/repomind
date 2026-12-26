import type { Metadata } from "next";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { AppHeader } from "@/components/site/AppHeader";

export const metadata: Metadata = { title: "Repositories" };

export default function DashboardPage() {
  return (
    <>
      <AppHeader />
      <Dashboard />
    </>
  );
}
