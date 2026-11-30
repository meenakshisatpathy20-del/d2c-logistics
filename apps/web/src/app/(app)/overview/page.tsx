import type { Metadata } from "next";
import { TodayView } from "./today-view";

export const metadata: Metadata = { title: "Today's numbers" };

export default function OverviewPage() {
  return <TodayView />;
}
