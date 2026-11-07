"use client";

import { ArrowRightIcon, SparklesIcon, TriangleAlertIcon } from "lucide-react";
import { buttonVariants } from "@repo/ui/components/button";

import { ASK_ADMIN_FOR_AI } from "@repo/contract/ai/ai-setup-copy";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { Link, useHost, useMayCallOnceKnown } from "@repo/plugin-sdk/app";

import { CopilotError } from "./copilot-error";
import type { CopilotOutage } from "./use-copilot-outage";

const SUGGESTIONS = [
  "Summarize my pipeline",
  "Find companies without a website",
  "Enrich selected companies",
] as const;

/**
 * Shown in place of suggestions when nothing can serve model calls yet. Admins get the reason and
 * a link to the AI settings; members, who can't change them, are asked to go to an admin.
 */
export const AiSetupNotice = ({ message }: { message: string | null }) => {
  const mayChangeAi = useMayCallOnceKnown(["ai", "updateSettings"]);
  const { slug: workspace } = useHost();
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <TriangleAlertIcon className="size-4 text-amber-500" aria-hidden="true" />
        Set up AI to use the copilot
      </p>
      {mayChangeAi ? (
        <>
          <p className="text-muted-foreground">
            {message ??
              "This workspace has no model to talk to yet. Add an Anthropic or OpenAI key, or use the AI Gateway."}
          </p>
          <div>
            <Link href={settingsHref(workspace, "ai")} className={buttonVariants({ size: "sm" })}>
              Open AI settings
              <ArrowRightIcon />
            </Link>
          </div>
        </>
      ) : (
        <p className="text-muted-foreground">{ASK_ADMIN_FOR_AI}</p>
      )}
    </div>
  );
};

interface CopilotWelcomeProps {
  /** False hides the suggestions behind the setup notice. */
  aiReady: boolean;
  aiStatusMessage: string | null;
  onPick: (suggestion: string) => void;
  /** While it has a message, the suggestions give way to it: picking one could only fail. */
  outage: CopilotOutage;
}

const NextStep = ({ aiReady, aiStatusMessage, onPick, outage }: CopilotWelcomeProps) => {
  if (!aiReady) {
    return <AiSetupNotice message={aiStatusMessage} />;
  }
  if (outage.message !== null) {
    return (
      <CopilotError
        message={outage.message}
        retryLabel="Try again"
        onRetry={() => outage.recheck()}
      />
    );
  }
  return (
    <ul aria-label="Suggestions" className="flex flex-col gap-1.5">
      {SUGGESTIONS.map((suggestion) => (
        <li key={suggestion}>
          <button
            type="button"
            onClick={() => onPick(suggestion)}
            className="w-full rounded-lg border bg-background px-3 py-2 text-left text-sm transition-colors outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {suggestion}
          </button>
        </li>
      ))}
    </ul>
  );
};

/** A new conversation: what the copilot can do, and a few things to ask. */
export const CopilotWelcome = (props: CopilotWelcomeProps) => (
  <div className="flex flex-1 flex-col justify-end gap-5 px-3 py-6">
    <div className="flex flex-col gap-2">
      <span className="flex size-8 items-center justify-center rounded-lg bg-muted">
        <SparklesIcon className="size-4" aria-hidden="true" />
      </span>
      <h2 className="text-base font-semibold">Ask about your workspace</h2>
      <p className="text-sm text-muted-foreground">
        The copilot reads and updates your records, runs plugin actions and sees what&apos;s on your
        screen. It asks before it changes anything.
      </p>
    </div>
    <NextStep {...props} />
  </div>
);
