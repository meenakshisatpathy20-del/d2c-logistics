import type { Metadata } from "next";
import { Suspense } from "react";
import { TrackView } from "./track-view";

export const metadata: Metadata = { title: "Track your order" };

export default function TrackPage() {
  return (
    <Suspense>
      <TrackView />
    </Suspense>
  );
}
