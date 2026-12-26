import type { Metadata } from "next";
import { Suspense } from "react";
import { AttemptCheck } from "./attempt-check";

export const metadata: Metadata = { title: "Did the courier come?" };

export default function AttemptPage() {
  return (
    <Suspense>
      <AttemptCheck />
    </Suspense>
  );
}
