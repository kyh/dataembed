import Link from "next/link";
import type { ReactNode } from "react";

const rendersOutsideRouter = (href: string) => {
  if (!href.startsWith("/")) {
    return true;
  }

  const lastSegment = href.split(/[?#]/u)[0]?.split("/").pop() ?? "";

  return lastSegment.includes(".");
};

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
