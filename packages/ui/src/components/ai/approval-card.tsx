"use client";

import type { ReactNode } from "react";
import { ShieldQuestionIcon } from "lucide-react";
import { cn } from "cn";

import { Button } from "@repo/ui/components/button";

interface ApprovalCardProps {
  allowOnceLabel?: string;
  alwaysAllowLabel?: string;
  /** Detail of what would happen (the fields to change, the records to delete). */
  children?: ReactNode;
  className?: string;
  denyLabel?: string;
  description?: ReactNode;
  icon?: ReactNode;
  onAllowOnce: () => void;
  onAlwaysAllow: () => void;
  onDeny: () => void;
  /** An answer is on its way: the buttons show it and can't be pressed twice. */
  responding?: "allowOnce" | "alwaysAllow" | "deny" | null;
  title: ReactNode;
  /** `destructive` for deletes and other changes that can't be undone. */
  tone?: "default" | "destructive";
}

/**
 * Human-in-the-loop approval for one agent action: what it wants to do, the detail, and Deny /
 * Always allow / Allow once. Once answered, the action continues as an ordinary trace row.
 */
export const ApprovalCard = ({
  allowOnceLabel = "Allow once",
  alwaysAllowLabel = "Always allow",
  children,
  className,
  denyLabel = "Deny",
  description,
  icon,
  onAllowOnce,
  onAlwaysAllow,
  onDeny,
  responding = null,
  title,
  tone = "default",
}: ApprovalCardProps) => {
  const locked = responding !== null;
  return (
    <section
      data-slot="approval-card"
      data-tone={tone}
      aria-label="Approval required"
      className={cn(
        "flex w-full min-w-0 flex-col gap-3 rounded-lg border bg-card p-3 text-card-foreground shadow-xs data-[tone=destructive]:border-destructive/40",
        className,
      )}
    >
      <div className="flex min-w-0 gap-2.5">
        <span
          aria-hidden="true"
          className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-muted-foreground in-data-[tone=destructive]:text-destructive [&_svg:not([class*='size-'])]:size-4"
        >
          {icon ?? <ShieldQuestionIcon />}
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-sm font-medium wrap-break-word">{title}</p>
          {description ? (
            <p className="text-xs text-muted-foreground wrap-break-word">{description}</p>
          ) : null}
        </div>
      </div>
      {children ? <div className="min-w-0 pl-6.5 text-xs">{children}</div> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={locked}
          loading={responding === "deny"}
          onClick={onDeny}
        >
          {denyLabel}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={locked}
          loading={responding === "alwaysAllow"}
          onClick={onAlwaysAllow}
        >
          {alwaysAllowLabel}
        </Button>
        <Button
          type="button"
          variant={tone === "destructive" ? "destructive" : "default"}
          size="sm"
          disabled={locked}
          loading={responding === "allowOnce"}
          onClick={onAllowOnce}
        >
          {allowOnceLabel}
        </Button>
      </div>
    </section>
  );
};
