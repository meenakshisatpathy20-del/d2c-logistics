import type { Metadata } from "next";
import { MissionControl } from "@/components/home/mission-control";

export const metadata: Metadata = { title: "Home" };

export default function HomePage() {
  return <MissionControl />;
}
