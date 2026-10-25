"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Streamdown } from "streamdown";
import type { Components } from "streamdown";
import { cn } from "cn";

import "streamdown/styles.css";

/** Same-origin paths (`/objects/companies/42`) navigate in the app; anything else opens a tab. */
export const isAppPath = (href: string | undefined): href is string =>
  href !== undefined && href.startsWith("/") && !href.startsWith("//");

interface MarkdownLinkProps {
  children?: ReactNode;
  className?: string;
  href?: string;
}

const MarkdownLink = ({ children, className, href }: MarkdownLinkProps) => {
  const classes = cn(
    "font-medium text-foreground underline decoration-muted-foreground/50 underline-offset-2 hover:decoration-foreground",
    className,
  );
  if (isAppPath(href)) {
    return (
      <Link href={href} className={classes}>
        {children}
      </Link>
    );
  }
  return (
    <a href={href} target="_blank" rel="noreferrer" className={classes}>
      {children}
    </a>
  );
};

const COMPONENTS: Components = {
  a: ({ children, className, href }) => (
    <MarkdownLink className={className} href={href}>
      {children}
    </MarkdownLink>
  ),
};

/** The links are ours or the model's sources; the in-app ones must not ask before navigating. */
const LINK_SAFETY = { enabled: false };

const ANIMATION = { animation: "blurIn" as const, duration: 180 };

interface CopilotMarkdownProps {
  children: string;
  /** Text is still arriving: animate new words and show a caret. */
  streaming: boolean;
}

/** An assistant reply: streamed markdown with in-app record links. */
export const CopilotMarkdown = ({ children, streaming }: CopilotMarkdownProps) => (
  <Streamdown
    className="min-w-0 space-y-2 text-sm leading-relaxed [&_table]:text-xs"
    components={COMPONENTS}
    linkSafety={LINK_SAFETY}
    mode={streaming ? "streaming" : "static"}
    isAnimating={streaming}
    animated={ANIMATION}
    caret={streaming ? "block" : undefined}
  >
    {children}
  </Streamdown>
);
