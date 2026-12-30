import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/app-shell";
import { ReturnsView } from "./returns-view";
import { RtoCheckIn } from "./rto-checkin";

export const metadata: Metadata = { title: "Returns" };

export default function ReturnsPage() {
  return (
    <>
      <PageHeader
        help="returns"
        title="Returns"
        subtitle="Customers ask on their tracking page. You approve, the courier picks it up, the warehouse checks it, finance refunds. Nothing is refunded without a person."
      />
      <ReturnsView />
      <RtoCheckIn />
    </>
  );
}
