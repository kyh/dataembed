"use client";

import Link from "next/link";
import { Button } from "@repo/ui/components/button";
import { Spinner } from "@repo/ui/components/spinner";

import { AddColumnDialog } from "./add-column-dialog";
import { useWebset } from "./use-webset";
import { WebsetTable } from "./webset-table";
import { SESSION_STATUS_LABELS } from "./webset-types";

/** Friendly labels for the agent's tools shown in the live activity line. */
const TOOL_LABELS: Record<string, string> = {
  get_webset: "Reading the webset",
  save_plan: "Saving the research plan",
  run_searches: "Searching the web",
  verify_results: "Verifying results & extracting data",
};

type ResultsViewProps = {
  sessionId: string;
};

export const ResultsView = ({ sessionId }: ResultsViewProps) => {
  const {
    sessionQuery,
    session,
    activity,
    isRunning,
    canResume,
    resume,
    isStartingRun,
    startRunError,
  } = useWebset(sessionId);

  if (sessionQuery.isPending) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (sessionQuery.isError || !session) {
    return (
      <div className="mx-auto max-w-md py-32 text-center">
        <p className="text-lg font-medium">Webset not found</p>
        <p className="text-muted-foreground mt-2 text-sm">
          It may have been deleted, or you may not have access to it.
        </p>
        <Button className="mt-6" render={<Link href="/" />}>
          Start a new search
        </Button>
      </div>
    );
  }

  const verified = session.results.filter((result) => result.status === "completed").length;
  const planReady = session.queries.length > 0;

  return (
    <div className="container space-y-4 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold">{session.originalQuery}</h1>
          <p className="text-muted-foreground mt-1 flex items-center gap-2 text-sm">
            {isRunning ? <Spinner className="size-3.5" /> : null}
            <span>
              {SESSION_STATUS_LABELS[session.status]}
              {session.results.length > 0
                ? ` · ${verified}/${session.results.length} verified`
                : null}
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canResume ? (
            <Button size="sm" onClick={resume} disabled={isStartingRun}>
              {isStartingRun ? "Resuming…" : "Resume run"}
            </Button>
          ) : null}
          <AddColumnDialog sessionId={sessionId} onAdded={resume} />
          <Button
            variant="outline"
            size="sm"
            render={<a href={`/api/sessions/${sessionId}/export?format=csv`} />}
          >
            CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            render={<a href={`/api/sessions/${sessionId}/export?format=json`} />}
          >
            JSON
          </Button>
        </div>
      </div>

      {startRunError ? <p className="text-destructive text-sm">{startRunError.message}</p> : null}

      {isRunning && activity.tools.length > 0 ? (
        <p className="text-muted-foreground animate-pulse text-sm font-medium">
          {activity.tools.map((tool) => TOOL_LABELS[tool] ?? tool).join(" · ")}…
        </p>
      ) : null}

      {activity.message ? (
        <p className="text-muted-foreground line-clamp-3 max-w-3xl text-sm whitespace-pre-line">
          {activity.message}
        </p>
      ) : null}

      {planReady ? (
        <div className="text-muted-foreground flex flex-wrap gap-2 text-xs">
          {session.queries.map((query) => (
            <span key={query.id} className="bg-muted rounded-full px-2 py-0.5">
              {query.status === "completed" ? "✓ " : query.status === "failed" ? "✗ " : "… "}
              {query.query}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">Designing the research plan…</p>
      )}

      {session.results.length > 0 ? (
        <WebsetTable session={session} />
      ) : planReady ? (
        <p className="text-muted-foreground py-16 text-center text-sm">
          Searching the web — results will stream in here.
        </p>
      ) : null}
    </div>
  );
};
