"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";

import { failureOf } from "@repo/contract/failure";
import type { ReadFailure } from "@repo/contract/failure";
import { workspacePath } from "@repo/contract/workspace/workspace-paths";
import { readFailureOf } from "@repo/plugin-sdk/read-state";

import { backHome, FailureState } from "./error-state";
import { useWorkspaceSlug } from "./workspace-provider";

/** A page whose own read failed: why, its way back, and Try again only where it can help. */
export const PageFailure = ({
  back,
  read,
  withHeader,
}: {
  back: { href: string; label: string } | null;
  read: ReadFailure;
  /** Settings pages sit under the settings layout's own header. */
  withHeader: boolean;
}) => (
  <FailureState
    actions={
      read.kind === "failed" ? (
        <Button variant="outline" size="sm" onClick={() => read.retry()}>
          Try again
        </Button>
      ) : null
    }
    back={back}
    failure={read.failure}
    withHeader={withHeader}
  />
);

export interface RouteErrorProps {
  /** What was thrown: an `Error` from a Server Component, anything from a client one. */
  error: unknown;
  /** Fetches the segment again from the server and renders it (`reset` would only re-render). */
  retry: () => void;
}

export const RouteError = ({
  error,
  retry,
  withHeader,
}: RouteErrorProps & {
  /** Settings pages sit under the settings layout's own header. */
  withHeader: boolean;
}) => {
  const workspace = useWorkspaceSlug();
  const onHome = usePathname() === workspacePath(workspace);
  // A query that threw keeps its error until reset; retrying without this would throw it again.
  const queries = useQueryErrorResetBoundary();
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the browser's console: the error this page caught is logged once, where a render would log it every time
  useEffect(() => {
    console.error(error);
  }, [error]);

  const tryAgain = () => {
    queries.reset();
    retry();
  };
  return (
    <PageFailure
      read={readFailureOf(failureOf(error), tryAgain)}
      back={onHome ? null : backHome(workspace)}
      withHeader={withHeader}
    />
  );
};
