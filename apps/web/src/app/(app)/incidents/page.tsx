import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/shell/app-shell";
import { IncidentsView } from "./incidents-view";

export const metadata: Metadata = { title: "Incidents" };

export default function IncidentsPage() {
  return (
    <>
      <PageHeader title="Incidents" subtitle="Many stuck parcels, one cause. Rules rank the cause from the evidence, the AI explains it, a person approves one fix, and the scans decide whether it worked." />
      <Suspense>
        <IncidentsView />
      </Suspense>
    </>
  );
}
