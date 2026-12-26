"use client";

import { useIsVisitor } from "@repo/plugin-sdk/app";
import { TriangleAlertIcon } from "lucide-react";

const FOR_MEMBERS = {
  text: "The copilot reads and updates your records, runs plugin actions and sees what's on your screen.",
  title: "Ask about your workspace",
};

const FOR_VISITORS = {
  text: "The copilot answers from these records and shows you the matching ones. Here it only reads; in your own workspace it also makes changes and builds pages.",
  title: "Ask about these records",
};

export const CopilotWelcome = ({ unavailable }: { unavailable: string | null }) => {
  const { text, title } = useIsVisitor() ? FOR_VISITORS : FOR_MEMBERS;

  return (
    <div className="flex flex-1 flex-col justify-end gap-5 px-3 py-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-title font-[560]">{title}</h2>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
      {unavailable === null ? null : (
        <output className="flex items-start gap-2 rounded-card border bg-fill-hover p-4 text-sm font-medium">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
          {unavailable}
        </output>
      )}
    </div>
  );
};
