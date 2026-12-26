"use client";

import { TriangleAlertIcon } from "lucide-react";

export const CopilotWelcome = ({ unavailable }: { unavailable: string | null }) => (
  <div className="flex flex-1 flex-col justify-end gap-5 px-3 py-6">
    <div className="flex flex-col gap-1.5">
      <h2 className="text-title font-[560]">Ask about your workspace</h2>
      <p className="text-sm text-muted-foreground">
        The copilot reads and updates your records, runs plugin actions and sees what&apos;s on your
        screen.
      </p>
    </div>
    {unavailable === null ? null : (
      <output className="flex items-start gap-2 rounded-card border bg-fill-hover p-4 text-sm font-medium">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
        {unavailable}
      </output>
    )}
  </div>
);
