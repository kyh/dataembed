import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@repo/ui/components/button";

import { notFoundRecoveryLinks } from "@/lib/agent/markdown";
import { rendersOutsideRouter } from "@/lib/agent/site-pages";

export const metadata: Metadata = {
  title: "Page not found",
};

const NotFound = () => (
  <div className="bg-base-950 flex min-h-svh flex-col items-center justify-center gap-4 px-8 text-center">
    <p className="text-base-500 font-mono text-sm">404</p>
    <h1 className="font-display text-3xl text-white sm:text-4xl">This page doesn&apos;t exist.</h1>
    <p className="text-base-400 max-w-md text-sm text-balance">
      The page you&apos;re looking for may have moved, or the link is wrong.
    </p>
    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
      <Button variant="alternative" render={<Link href="/" />} nativeButton={false}>
        Go home
      </Button>
      <Button variant="muted" render={<Link href="/docs" />} nativeButton={false}>
        Read the docs
      </Button>
    </div>
    <ul className="text-base-500 mt-6 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs">
      {notFoundRecoveryLinks
        .filter((link) => link.href !== "/" && link.href !== "/docs")
        .map((link) =>
          link.href && rendersOutsideRouter(link.href) ? (
            <li key={link.label}>
              <a href={link.href} className="hover:text-white">
                {link.label}
              </a>
            </li>
          ) : (
            <li key={link.label}>
              <Link href={link.href ?? "/"} className="hover:text-white">
                {link.label}
              </Link>
            </li>
          ),
        )}
    </ul>
  </div>
);

export default NotFound;
