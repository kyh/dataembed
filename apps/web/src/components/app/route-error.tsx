"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ORPCError } from "@orpc/client";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";

import { PageHeader } from "./page-header";

export interface RouteErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/** A page whose data failed to load: unknown ids and slugs say so; anything else offers a retry. */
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

  const notFound = error instanceof ORPCError && error.code === "NOT_FOUND";
  const title = notFound ? "Not found" : "Something went wrong";
  const retry = () => {
    queries.reset();
    reset();
  };

  return (
    <>
      {withHeader ? <PageHeader title={title} /> : null}
      <div className="flex flex-col items-center gap-3 p-12 text-center text-sm text-muted-foreground">
        {withHeader ? null : <p className="font-medium text-foreground">{title}</p>}
        <p className="max-w-md text-balance">
          {notFound ? error.message : "This page couldn't load. Trying again usually fixes it."}
        </p>
        <div className="flex items-center gap-2">
          {notFound ? null : (
            <Button variant="outline" size="sm" onClick={retry}>
              Try again
            </Button>
          )}
          <Button variant="outline" size="sm" render={<Link href="/home" />} nativeButton={false}>
            Back to home
          </Button>
        </div>
      </div>
    </>
  );
};
