"use client";

import { useEffect } from "react";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";

import { backHome, ErrorState, NotFoundState } from "./error-state";
import { missingMessage, routeErrorKind } from "./route-error-kind";
import { useWorkspaceSlug } from "./workspace-provider";

export interface RouteErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/**
 * A page whose data failed to load. Answers that won't change (an unknown id, no access) say so
 * with nothing to retry; anything else offers a retry.
 */
export const RouteError = ({
  error,
  reset,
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
  const retry = () => {
    queries.reset();
    reset();
  };
  return (
    <ErrorState
      title="Something went wrong"
      message="This page couldn't load. Trying again usually fixes it."
      withHeader={withHeader}
      back={backHome(workspace)}
      actions={
        <Button variant="outline" size="sm" onClick={retry}>
          Try again
        </Button>
      }
    />
  );
};
