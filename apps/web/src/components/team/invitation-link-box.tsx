"use client";

import { cn } from "cn";

import { CopyButton } from "@/app/(app)/settings/ai/_components/code-snippet";

/** An invitation's link on one line (it scrolls when long), with a copy button beside it. */
export const InvitationLinkBox = ({
  className,
  label,
  link,
}: {
  className?: string;
  /** For screen readers ("Copy the invitation link for ada@example.com"). */
  label: string;
  link: string;
}) => (
  <div className={cn("flex min-w-0 items-center gap-1 rounded-md border bg-muted/50", className)}>
    <code className="min-w-0 flex-1 overflow-x-auto py-2 pl-3 font-mono text-xs whitespace-nowrap">
      {link}
    </code>
    <CopyButton label={label} value={link} className="mr-1.5 shrink-0" />
  </div>
);
