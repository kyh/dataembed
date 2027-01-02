"use client";

import { Button } from "@repo/ui/components/button";
import { cn } from "cn";
import * as React from "react";

type ApprovalAnswer = "allowOnce" | "alwaysAllow" | "deny";

const ApprovalContext = React.createContext<ApprovalAnswer | null>(null);

/**
 * Something that waits for a person's yes. `answering`: the answer on its way, which locks the
 * buttons and turns the pressed one into a spinner; `null` while nobody has answered.
 */
const Approval = ({
  answering,
  className,
  ...props
}: React.ComponentProps<"article"> & { answering: ApprovalAnswer | null }) => (
  <ApprovalContext value={answering}>
    <article
      data-slot="approval"
      aria-busy={answering !== null}
      className={cn(
        "@container flex flex-col gap-3 raised p-3.5 text-(length:--ui-text) text-card-foreground",
        className,
      )}
      {...props}
    />
  </ApprovalContext>
);

/** An icon, if it has one, beside its title and what is said about it. */
const ApprovalHeader = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="approval-header"
    className={cn("flex min-w-0 items-start gap-3", className)}
    {...props}
  />
);

const ApprovalIcon = ({ className, ...props }: React.ComponentProps<"span">) => (
  <span
    data-slot="approval-icon"
    aria-hidden="true"
    className={cn(
      "flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground shadow-(--edge) [&_svg]:size-4",
      className,
    )}
    {...props}
  />
);

const ApprovalContent = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="approval-content"
    className={cn("flex min-w-0 flex-1 flex-col gap-0.5", className)}
    {...props}
  />
);

const ApprovalTitle = ({ children, className, ...props }: React.ComponentProps<"h4">) => (
  <h4
    data-slot="approval-title"
    className={cn("leading-5 font-medium wrap-break-word", className)}
    {...props}
  >
    {children}
  </h4>
);

const ApprovalDescription = ({ className, ...props }: React.ComponentProps<"p">) => (
  <p
    data-slot="approval-description"
    className={cn("text-xs leading-4.5 wrap-break-word text-muted-foreground", className)}
    {...props}
  />
);

const ApprovalActions = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="approval-actions"
    className={cn("flex flex-wrap items-center justify-end gap-2", className)}
    {...props}
  />
);

/** One of the answers. Allowing this once is the one that stands out. */
const ApprovalButton = ({
  answer,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "disabled" | "loading" | "variant"> & {
  answer: ApprovalAnswer;
}) => {
  const answering = React.use(ApprovalContext);

  return (
    <Button
      data-slot="approval-button"
      type="button"
      size="sm"
      variant={answer === "allowOnce" ? "default" : "secondary"}
      disabled={answering !== null}
      loading={answering === answer}
      {...props}
    />
  );
};

export {
  Approval,
  ApprovalActions,
  ApprovalButton,
  ApprovalContent,
  ApprovalDescription,
  ApprovalHeader,
  ApprovalIcon,
  ApprovalTitle,
};
