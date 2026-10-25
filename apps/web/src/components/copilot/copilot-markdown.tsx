"use client";

import { createContext, use } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Streamdown } from "streamdown";
import type { Components } from "streamdown";
import { cn } from "cn";

// Any dummy origin works: only whether the href stays on it matters.
const SAME_ORIGIN = "http://localhost";

/**
 * Same-origin paths (`/objects/companies/42`) navigate in the app; anything else opens a tab.
 * Resolving against an origin catches protocol-relative (`//evil.com`) and backslash
 * (`/\evil.com`, which WHATWG normalizes to `//evil.com`) hrefs, as `safeNextPath` does.
 */
export const isAppPath = (href: string | undefined): href is string => {
  if (href === undefined || !href.startsWith("/") || href.startsWith("/\\")) {
    return false;
  }
  try {
    return new URL(href, SAME_ORIGIN).origin === SAME_ORIGIN;
  } catch {
    return false;
  }
};

const LINK_CLASSES =
  "font-medium text-foreground underline decoration-muted-foreground/50 underline-offset-2 hover:decoration-foreground";

interface MarkdownLinkProps {
  children?: ReactNode;
  className?: string;
  href?: string;
}

/** Set inside a link, where an image must not render a link of its own (`<a>` in `<a>`). */
const InsideLink = createContext(false);

const MarkdownLink = ({ children, className, href }: MarkdownLinkProps) => {
  const classes = cn(LINK_CLASSES, className);
  const content = <InsideLink value>{children}</InsideLink>;
  if (isAppPath(href)) {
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

/** A web URL the person may open; `data:` and other schemes have nothing to link to. */
const webUrl = (src: string | Blob | undefined): URL | undefined => {
  if (src === undefined || src instanceof Blob) {
    return undefined;
  }
  try {
    const url = new URL(src);
    return url.protocol === "https:" || url.protocol === "http:" ? url : undefined;
  } catch {
    return undefined;
  }
};

interface MarkdownImageProps {
  alt?: string;
  src?: string | Blob;
}

/**
 * Model output never loads images: a remote `![](https://…?d=<secret>)` would send whatever the
 * model put in the URL to that host the moment the reply renders. A web image becomes a link the
 * person can choose to open; anything else shows its alt text. Inside a link (a linked logo) it is
 * that link's text: the link goes where the markdown pointed, not to the image host.
 */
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
  // `<picture><source srcset>` survives sanitizing; without an <img> it loads nothing, but drop it.
  source: () => null,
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
