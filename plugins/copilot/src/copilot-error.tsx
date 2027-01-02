"use client";

import { Button } from "@repo/ui/components/button";
import { hasContent } from "@repo/ui/lib/has-content";
import { RotateCcwIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

export const CopilotError = ({
  children,
  message,
  onRetry,
}: {
  children?: ReactNode;
  message: string;
  onRetry?: () => void;
}) => (
  <div
    role="alert"
    className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
  >
    <p className="flex items-start gap-2 text-destructive">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 wrap-break-word">{message}</span>
    </p>
    {hasContent(children) || onRetry !== undefined ? (
      <div className="flex flex-wrap gap-2">
        {children}
        {onRetry ? (
          <Button type="button" variant="secondary" size="xs" onClick={onRetry}>
            <RotateCcwIcon data-icon="inline-start" />
            Try again
          </Button>
        ) : null}
      </div>
    ) : null}
  </div>
);
