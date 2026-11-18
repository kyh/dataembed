import type { ReactNode } from "react";
import Link from "next/link";

/**
 * Hrefs the client router can't take: off-site ones, and on-site route handlers rather than App
 * Router pages (`/llms.txt`, `/sitemap.xml`), for which it would fetch an RSC payload and fall
 * back to a full load.
 */
const rendersOutsideRouter = (href: string): boolean => {
  if (!href.startsWith("/")) {
    return true;
  }
  const lastSegment = href.split(/[?#]/u)[0]?.split("/").pop() ?? "";
  return lastSegment.includes(".");
};

/**
 * Any href with a scheme (`https:`, `mailto:`). In a new tab: the Mac app's window refuses to
 * navigate off our origin in place, and hands only a new-window request to the system.
 */
const OFF_SITE = /^[a-z][a-z\d+.-]*:/iu;

/** A link to any href: through the router when it can take it, else a plain `<a>` (off-site ones in a new tab). */
export const SiteLink = ({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) => {
  if (!rendersOutsideRouter(href)) {
    return (
      <Link href={href} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a
      href={href}
      className={className}
      {...(OFF_SITE.test(href) ? { rel: "noreferrer", target: "_blank" } : {})}
    >
      {children}
    </a>
  );
};
