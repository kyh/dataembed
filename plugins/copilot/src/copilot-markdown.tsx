"use client";

import { createContext, use } from "react";
import type { ReactNode } from "react";
import { Streamdown } from "streamdown";
import type { Components } from "streamdown";
import { cn } from "cn";

import { sameOriginPath } from "@repo/contract/workspace/workspace-paths";
import { Link } from "@repo/plugin-sdk/app";

const LINK_CLASSES =
  "font-medium text-foreground underline decoration-muted-foreground/50 underline-offset-2 hover:decoration-foreground";

interface MarkdownLinkProps {
  children?: ReactNode;
  className?: string;
  href?: string;
}

const InsideLink = createContext(false);

const MarkdownLink = ({ children, className, href }: MarkdownLinkProps) => {
  const classes = cn(LINK_CLASSES, className);
  const content = <InsideLink value>{children}</InsideLink>;

  if (href !== undefined && sameOriginPath(href) !== null) {
    return (
      <Link href={href} className={classes}>
        {content}
      </Link>
    );
  }

  return (
    <a href={href} target="_blank" rel="noreferrer" className={classes}>
      {content}
    </a>
  );
};

const webUrl = (src: string | Blob | undefined) => {
  if (src === undefined || src instanceof Blob || !URL.canParse(src)) {
    return;
  }

  const url = new URL(src);

  return url.protocol === "https:" || url.protocol === "http:" ? url : undefined;
};

interface MarkdownImageProps {
  alt?: string;
  src?: string | Blob;
}

const MarkdownImage = ({ alt, src }: MarkdownImageProps) => {
  const insideLink = use(InsideLink);
  const url = webUrl(src);

  if (!url) {
    return alt ? <span>{alt}</span> : null;
  }

  if (insideLink) {
    return <span>{alt || url.host}</span>;
  }

  return (
    <a href={url.href} target="_blank" rel="noreferrer" className={LINK_CLASSES}>
      {alt || url.host}
    </a>
  );
};

const COMPONENTS: Components = {
  a: ({ children, className, href }) => (
    <MarkdownLink className={className} href={href}>
      {children}
    </MarkdownLink>
  ),
  img: ({ alt, src }) => <MarkdownImage alt={alt} src={src} />,
  source: () => null,
};

const LINK_SAFETY = { enabled: false };

const ANIMATION = { animation: "blurIn" as const, duration: 180 };

interface CopilotMarkdownProps {
  children: string;
  streaming: boolean;
}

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
