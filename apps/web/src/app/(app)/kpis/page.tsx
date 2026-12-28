import type { Metadata } from "next";
import { Suspense } from "react";
import { KpiView } from "./kpi-view";

export const metadata: Metadata = { title: "Is it working?" };

export default function KpiPage() {
  return (
    <Suspense>
      <KpiView />
    </Suspense>
  );
}
