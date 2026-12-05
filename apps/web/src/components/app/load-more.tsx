"use client";

import type { LoadMoreProps } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";

import { ReadFallback } from "#/components/app/read-fallback.tsx";

/** The host's `LoadMore`. */
export const LoadMore = ({ className, more }: LoadMoreProps) => {
  switch (more.kind) {
    case "none": {
      return null;
    }

    case "failed": {
      return <ReadFallback className={className} read={more.read} />;
    }

    case "loading":
    case "available": {
      return (
        <Button
          variant="ghost"
          size="xs"
          className={className}
          loading={more.kind === "loading"}
          onClick={more.kind === "available" ? more.load : undefined}
        >
          Load more
        </Button>
      );
    }

    default: {
      return more satisfies never;
    }
  }
};
