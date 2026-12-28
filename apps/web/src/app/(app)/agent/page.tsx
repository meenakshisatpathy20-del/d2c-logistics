import type { Metadata } from "next";
import { Suspense } from "react";
import { AgentChat } from "./agent-chat";
import { Oversight } from "./oversight";

export const metadata: Metadata = { title: "Ops agent" };

export default function AgentPage() {
  return (
    <Suspense>
      <AgentChat />
      <Oversight />
    </Suspense>
  );
}
