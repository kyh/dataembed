"use client";

import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { RotateCwIcon, TriangleAlertIcon } from "lucide-react";
import { createContext, createElement, Fragment, Suspense, use, useMemo } from "react";
import type { ReactNode } from "react";
import { ErrorBoundary } from "react-error-boundary";
import type { FallbackProps, OnErrorCallback } from "react-error-boundary";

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

/** A workspace plugin's section whose panel its plugin no longer has: reloading won't bring it. */
export const RemovedContribution = ({ title }: { title: string }) => (
  <output className="block rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
    {title} was removed from its plugin.
  </output>
);

type CrashFallback = (args: { error: Error; retry: () => void }) => ReactNode;

const BoundaryContext = createContext<{ fallback: CrashFallback | null; title: string }>({
  fallback: null,
  title: "This section",
});

const Crashed = ({ error, resetErrorBoundary }: FallbackProps) => {
  const { fallback, title } = use(BoundaryContext);

  if (fallback) {
    return createElement(
      Fragment,
      null,
      fallback({
        error: error instanceof Error ? error : new Error(String(error)),
        retry: resetErrorBoundary,
      }),
    );
  }

  return <ContributionCrashed title={title} onRetry={resetErrorBoundary} />;
};

const logCrash = (id: string) =>
  ((error) => {
    console.error(`[plugins] ${id} failed`, error);
  }) satisfies OnErrorCallback;

/** A crash stays in its section. Keyed by the full id, so another contribution starts afresh. */
export const ContributionBoundary = ({
  children,
  fallback,
  id,
  title,
}: {
  children: ReactNode;
  /** Replaces the crash chip (the view host renders the table here). */
  fallback?: CrashFallback;
  id: string;
  title: string;
}) => {
  const crash = useMemo(() => ({ fallback: fallback ?? null, title }), [fallback, title]);
  const onError = useMemo(() => logCrash(id), [id]);
  const { reset: onReset } = useQueryErrorResetBoundary();

  return (
    <BoundaryContext value={crash}>
      <ErrorBoundary
        resetKeys={[id]}
        onError={onError}
        onReset={onReset}
        FallbackComponent={Crashed}
      >
        <Suspense fallback={<Skeleton className="h-16" />}>{children}</Suspense>
      </ErrorBoundary>
    </BoundaryContext>
  );
};
