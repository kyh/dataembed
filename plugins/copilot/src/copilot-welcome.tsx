"use client";

import { SparklesIcon, TriangleAlertIcon } from "lucide-react";

/** What the copilot does, and that it can't start a conversation here yet. */
export const CopilotWelcome = () => (
  <div className="flex flex-1 flex-col justify-end gap-5 px-3 py-6">
    <div className="flex flex-col gap-2">
      <span className="flex size-8 items-center justify-center rounded-lg bg-muted">
        <SparklesIcon className="size-4" aria-hidden="true" />
      </span>
      <h2 className="text-base font-semibold">Ask about your workspace</h2>
      <p className="text-sm text-muted-foreground">
        The copilot reads and updates your records, runs plugin actions and sees what&apos;s on your
        screen.
      </p>
    </div>
    <output className="flex items-center gap-2 rounded-lg border bg-card p-4 text-sm font-medium">
      <TriangleAlertIcon className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
      The copilot isn&apos;t available yet.
    </output>
  </div>
);
