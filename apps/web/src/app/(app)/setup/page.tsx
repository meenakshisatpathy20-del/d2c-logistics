import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/app-shell";
import { SetupWizard } from "./setup-wizard";

export const metadata: Metadata = { title: "Set up your company" };

export default function SetupPage() {
  return (
    <>
      <PageHeader title="Set up your company" subtitle="Five steps to your first booked parcel. Skip any step and come back to it later." />
      <SetupWizard />
    </>
  );
}
