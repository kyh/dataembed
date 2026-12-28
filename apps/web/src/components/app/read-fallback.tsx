"use client";

import type { ReadFallbackProps } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { cn } from "cn";
import { createElement, Fragment } from "react";

import { GivePasswordButton } from "#/components/app/give-password.tsx";

/**
 * The host's `ReadFallback`. A span, so it nests in phrasing content (a stat, a heading, a menu),
 * and inline-level boxes, so a caller's padding takes room.
 */
export const ReadFallback = ({ className, loading, read }: ReadFallbackProps) => {
  switch (read.kind) {
    case "loading": {
      return createElement(Fragment, null, loading ?? <Skeleton className="h-16 w-full" />);
    }

    case "unavailable": {
      return read.failure.kind === "needs_password" ? (
        <span
          className={cn(
            "inline-flex flex-wrap items-center gap-2 text-sm text-muted-foreground",
            className,
          )}
        >
          {read.failure.message}
          <GivePasswordButton dataSource={read.failure.dataSource} />
        </span>
      ) : (
        <span className={cn("inline-block text-sm text-muted-foreground", className)}>
          {read.failure.message}
        </span>
      );
    }

    case "failed": {
      return (
        <span
          className={cn(
            "inline-flex flex-wrap items-center gap-2 text-sm text-muted-foreground",
            className,
          )}
        >
          {read.failure.message}
          <Button
            variant="secondary"
            size="xs"
            onClick={() => {
              read.retry();
            }}
          >
            Try again
          </Button>
        </span>
      );
    }

    default: {
      return read satisfies never;
    }
  }
};
