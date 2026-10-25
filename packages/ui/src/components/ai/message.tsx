import type { ComponentProps } from "react";
import { cn } from "cn";

/**
 * A chat message. The person's messages sit in a bubble on the right; the assistant's take the
 * full width with no bubble, so markdown, traces and approval cards have room.
 */
export const Message = ({
  className,
  from,
  ...props
}: ComponentProps<"div"> & { from: "assistant" | "user" }) => (
  <div
    data-slot="message"
    data-from={from}
    className={cn(
      "group/message flex w-full min-w-0 flex-col gap-2 text-sm data-[from=user]:items-end",
      className,
    )}
    {...props}
  />
);

/** The message body: a bubble for the person, plain flowing content for the assistant. */
export const MessageContent = ({ className, ...props }: ComponentProps<"div">) => (
  <div
    data-slot="message-content"
    className={cn(
      "flex min-w-0 flex-col gap-2.5 leading-relaxed wrap-break-word",
      "group-data-[from=assistant]/message:w-full",
      "group-data-[from=user]/message:max-w-[85%] group-data-[from=user]/message:rounded-xl group-data-[from=user]/message:bg-muted group-data-[from=user]/message:px-3 group-data-[from=user]/message:py-2 group-data-[from=user]/message:whitespace-pre-wrap",
      className,
    )}
    {...props}
  />
);

/** Small muted line under a message: a failed send, a timestamp, actions. */
export const MessageFooter = ({ className, ...props }: ComponentProps<"div">) => (
  <div
    data-slot="message-footer"
    className={cn("flex min-w-0 items-center gap-2 text-xs text-muted-foreground", className)}
    {...props}
  />
);
