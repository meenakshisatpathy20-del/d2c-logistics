import type { Metadata } from "next";
import { MissionControl } from "@/components/home/mission-control";

export const metadata: Metadata = { title: "AI team" };

export default function AiTeamPage() {
  return <MissionControl />;
}
