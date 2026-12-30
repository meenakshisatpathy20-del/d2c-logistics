"use client";

/** Audit M9: one panel failing shows this, not a blank page; the rest of the site keeps working. */
export default function ScreenError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-md p-6 text-center">
      <p className="text-[16px] font-semibold text-ink">Something went wrong on this screen.</p>
      <p className="mt-1 text-[14px] text-muted">Your data is safe. Try again, or reload the page.</p>
      <button type="button" onClick={reset} className="mt-4 min-h-11 rounded-lg bg-ink px-5 text-[15px] font-semibold text-white">
        Try again
      </button>
    </div>
  );
}
