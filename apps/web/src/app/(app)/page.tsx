import type { Metadata } from "next";
import { MissionControl } from "@/components/home/mission-control";

export const metadata: Metadata = { title: "Mission control" };

export default function HomePage() {
  return <MissionControl />;
}
