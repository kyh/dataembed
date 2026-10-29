"use client";

import { useEffect } from "react";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";

import { backHome, ErrorState, NotFoundState } from "./error-state";
import { missingMessage, routeErrorKind } from "./route-error-kind";
import { useWorkspaceSlug } from "./workspace-provider";

export interface RouteErrorProps {
  /** What was thrown: an `Error` from a Server Component, anything from a client one. */
  error: unknown;
  /** Fetches the segment again from the server and renders it (`reset` would only re-render). */
  retry: () => void;
}

/**
 * A page whose data failed to load. Answers that won't change (an unknown id, no access) say so
 * with nothing to retry; anything else offers a retry.
 */
export const RouteError = ({
  error,
  retry,
  withHeader,
}: RouteErrorProps & {
  /** Settings pages sit under the settings layout's own header. */
  withHeader: boolean;
}) => {
  const workspace = useWorkspaceSlug();
  // A query that threw keeps its error until reset; retrying without this would throw it again.
  const queries = useQueryErrorResetBoundary();
  useEffect(() => {
    console.error(error);
  }, [error]);

  // What was thrown may be anything; only an Error says why (and an oRPC one, how it was refused).
  if (error instanceof Error) {
    const kind = routeErrorKind(error);
    if (kind === "missing") {
      return (
        <NotFoundState
          message={missingMessage(error)}
          withHeader={withHeader}
          workspace={workspace}
        />
      );
    }
    if (kind === "forbidden") {
      return (
        <ErrorState
          title="Not allowed"
          message={error.message}
          withHeader={withHeader}
          back={backHome(workspace)}
        />
      );
    }
  }
  const tryAgain = () => {
    queries.reset();
    retry();
  };
  return (
    <ErrorState
      title="Something went wrong"
      message="This page couldn't load. Trying again usually fixes it."
      withHeader={withHeader}
      back={backHome(workspace)}
      actions={
        <Button variant="outline" size="sm" onClick={tryAgain}>
          Try again
        </Button>
      }
    />
  );
};
