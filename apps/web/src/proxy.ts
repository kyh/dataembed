import { NextResponse } from "next/server";

import { getSessionCookie } from "better-auth/cookies";

import type { NextRequest } from "next/server";
import { authPageHref } from "@/auth/next-path";
import { isProtectedPath } from "@/auth/protected-routes";
import { negotiateMediaType, notAcceptableBody, withVaryAccept } from "@/lib/agent/accept";
import { hasMarkdownVersion } from "@/lib/agent/prose-paths";

/**
 * Optimistic auth: no session cookie at all on a protected page is a 307 to login; the page's own
 * requireUser is the real gate. Markdown negotiation (https://acceptmarkdown.com/recipes/nextjs)
 * happens here because Server Components render HTML unconditionally.
 */

const MARKDOWN_ROUTE_PREFIX = "/api/markdown";

/** Next's RSC vary tokens must survive, not be replaced. */
const applyVary = (response: NextResponse): NextResponse => {
  response.headers.set("Vary", withVaryAccept(response.headers.get("Vary")));
  return response;
};

/** Mirrors the markdown matcher's `has`. */
const namesMarkdown = (accept: string | null) =>
  accept?.toLowerCase().includes("markdown") ?? false;

export const proxy = (request: NextRequest) => {
  const { pathname } = request.nextUrl;
  const accept = request.headers.get("accept");
  const negotiated = namesMarkdown(accept) && hasMarkdownVersion(pathname);
  const chosen = negotiated ? negotiateMediaType(accept) : "text/html";

  if (chosen === "text/markdown") {
    const url = request.nextUrl.clone();
    url.pathname = `${MARKDOWN_ROUTE_PREFIX}${pathname === "/" ? "" : pathname}`;
    return applyVary(NextResponse.rewrite(url));
  }

  // Accepts nothing we produce: the one case RFC 9110 wants a 406 for.
  if (chosen === null) {
    return new Response(notAcceptableBody(accept), {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
        Vary: "Accept",
      },
      status: 406,
    });
  }

  if (isProtectedPath(pathname) && !getSessionCookie(request)) {
    return NextResponse.redirect(new URL(authPageHref("/auth/login", pathname), request.url));
  }

  return negotiated ? applyVary(NextResponse.next()) : NextResponse.next();
};

/**
 * The slug pattern repeats `WORKSPACE_SLUG_SOURCE` as a literal: Next reads the matcher statically.
 * Otherwise only an `Accept` naming markdown invokes the proxy, so HTML views never pay for it; one
 * naming neither gets HTML, not 406, which RFC 9110 §12.5.1 allows. Case-insensitivity is spelled
 * per character: Next and Vercel compile `has` to regexes with no shared inline flag.
 */
export const config = {
  matcher: [
    "/workspaces/:path*",
    "/:workspace([a-z0-9]+(?:-[a-z0-9]+)*-[a-z0-9]{6})/:path*",
    {
      has: [{ key: "accept", type: "header", value: ".*[Mm][Aa][Rr][Kk][Dd][Oo][Ww][Nn].*" }],
      source:
        "/((?!api/|_next/|_vercel/|favicon/|og/|favicon\\.ico$|icon\\.svg$|apple-icon\\.png$|manifest\\.webmanifest$|robots\\.txt$|sitemap\\.xml$|llms\\.txt$|openapi\\.json$|opengraph-image).*)",
    },
  ],
};
