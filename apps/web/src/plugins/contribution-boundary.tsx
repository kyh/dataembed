"use client";

import { createContext, Suspense, use, useMemo } from "react";
import type { ReactNode } from "react";
import { ErrorBoundary } from "react-error-boundary";
import type { FallbackProps, OnErrorCallback } from "react-error-boundary";
import { RotateCwIcon, TriangleAlertIcon } from "lucide-react";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";

/** A status chip: "{title} couldn't load · Retry". */
const ContributionCrashed = ({ onRetry, title }: { onRetry: () => void; title: string }) => (
  <output className="flex flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
    <TriangleAlertIcon className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
    <span>{title} couldn&apos;t load</span>
    <span aria-hidden="true">·</span>
    <Button variant="link" size="sm" className="h-auto p-0" onClick={onRetry}>
      <RotateCwIcon aria-hidden="true" />
      Retry
    </Button>
  </output>
);

/** Deploy skew: a section the page names that this version of the app doesn't ship. */
export const UnknownContribution = ({ title }: { title: string }) => (
  <output className="block rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
    {title} isn&apos;t available in this version. Reload to see it.
  </output>
);

type CrashFallback = (args: { error: Error; retry: () => void }) => ReactNode;

/** What the crash fallback of the boundary around it shows. */
const BoundaryContext = createContext<{ fallback: CrashFallback | null; title: string }>({
  fallback: null,
  title: "This section",
});

const Crashed = ({ error, resetErrorBoundary }: FallbackProps) => {
  const { fallback, title } = use(BoundaryContext);
  if (fallback) {
    return fallback({
      error: error instanceof Error ? error : new Error(String(error)),
      retry: resetErrorBoundary,
    });
  }
  return <ContributionCrashed title={title} onRetry={resetErrorBoundary} />;
};

const logCrash =
  (id: string): OnErrorCallback =>
  (error) => {
    console.error(`[plugins] ${id} failed`, error);
  };

/**
 * What a plugin's UI renders inside: a crash stays in its section (the
 * chip, or the caller's `fallback`, offers a retry) and a lazy one shows a skeleton, or the
 * caller's `loading`, while it loads. Keyed by the contribution's full id, so moving to another
 * one starts afresh.
 */
export const ContributionBoundary = ({
  children,
  fallback,
  id,
  loading,
  title,
}: {
  children: ReactNode;
  /** Replaces the crash chip (the view frame renders the table here). */
  fallback?: CrashFallback;
  id: string;
  /** Replaces the skeleton (the view frame keeps its header and toolbar). */
  loading?: ReactNode;
  title: string;
}) => {
  const crash = useMemo(() => ({ fallback: fallback ?? null, title }), [fallback, title]);
  const onError = useMemo(() => logCrash(id), [id]);
  // A query that threw keeps its error until reset; retrying without this would throw it again.
  const { reset: onReset } = useQueryErrorResetBoundary();
  return (
    <BoundaryContext value={crash}>
      <ErrorBoundary
        resetKeys={[id]}
        onError={onError}
        onReset={onReset}
        FallbackComponent={Crashed}
      >
        <Suspense fallback={loading ?? <Skeleton className="h-16" />}>{children}</Suspense>
      </ErrorBoundary>
    </BoundaryContext>
  );
};
