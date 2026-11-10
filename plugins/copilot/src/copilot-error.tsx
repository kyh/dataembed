"use client";

import type { ReactNode } from "react";
import { RotateCcwIcon, TriangleAlertIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";

type Retry = { onRetry: () => void; retryLabel: string } | { onRetry?: never; retryLabel?: never };

export const CopilotError = ({
  children,
  message,
  onRetry,
  retryLabel,
}: Retry & { children?: ReactNode; message: string }) => (
  <div
    role="alert"
    className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
  >
    <p className="flex items-start gap-2 text-destructive">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 wrap-break-word">{message}</span>
    </p>
    {children || onRetry ? (
      <div className="flex flex-wrap gap-2">
        {children}
        {onRetry ? (
          <Button type="button" variant="outline" size="xs" onClick={onRetry}>
            <RotateCcwIcon />
            {retryLabel}
          </Button>
        ) : null}
      </div>
    ) : null}
  </div>
);
