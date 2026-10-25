"use client";

import { useEffect } from "react";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";

import { ErrorState } from "./error-state";
import { routeErrorKind } from "./route-error-kind";

export interface RouteErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

const reload = () => window.location.reload();

/**
 * A page whose data failed to load. Answers that won't change (an unknown id, no access) say so
 * with nothing to retry; an out-of-date tab offers a reload; anything else offers a retry.
 */
export const RouteError = ({
  error,
  reset,
  withHeader,
}: RouteErrorProps & {
  /** Settings pages sit under the settings layout's own header. */
  withHeader: boolean;
}) => {
  // A query that threw keeps its error until reset; retrying without this would throw it again.
  const queries = useQueryErrorResetBoundary();
  useEffect(() => {
    console.error(error);
  }, [error]);

  const kind = routeErrorKind(error);
  if (kind === "missing") {
    return <ErrorState title="Not found" message={error.message} withHeader={withHeader} />;
  }
  if (kind === "forbidden") {
    return <ErrorState title="Not allowed" message={error.message} withHeader={withHeader} />;
  }
  if (kind === "stale") {
    return (
      <ErrorState
        title="Out of date"
        message={error.message}
        withHeader={withHeader}
        actions={
          <Button variant="outline" size="sm" onClick={reload}>
            Reload
          </Button>
        }
      />
    );
  }
  const retry = () => {
    queries.reset();
    reset();
  };
  return (
    <ErrorState
      title="Something went wrong"
      message="This page couldn't load. Trying again usually fixes it."
      withHeader={withHeader}
      actions={
        <Button variant="outline" size="sm" onClick={retry}>
          Try again
        </Button>
      }
    />
  );
};
