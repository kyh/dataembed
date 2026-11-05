import { NextResponse } from "next/server";

import { getSessionCookie } from "better-auth/cookies";

import type { NextRequest } from "next/server";
import { isProtectedPath, loginPathFor } from "@/auth/protected-routes";
import { negotiateMediaType, notAcceptableBody, withVaryAccept } from "@/lib/agent/accept";
import { hasMarkdownVersion } from "@/lib/agent/prose-paths";

/**
 * Two jobs, each on its own matcher entry below.
 *
 * Optimistic auth: a protected page requested with no better-auth session
 * cookie at all gets a 307 to login before anything renders. The cookie is not
 * validated here; the page's own requireUser, behind Suspense, is the gate.
 *
 * Markdown content negotiation, to the acceptmarkdown.com contract: one URL,
 * two representations, `Vary: Accept` on both.
 * <https://acceptmarkdown.com/recipes/nextjs>
 *
 * Server Components render HTML unconditionally, so the proxy is the only place
 * this can happen — it rewrites Markdown-preferring requests to
 * `/api/markdown/*` before the page renders.
 */

const MARKDOWN_ROUTE_PREFIX = "/api/markdown";

/** `Vary: Accept` has to survive alongside Next's RSC vary tokens, not replace them. */
const applyVary = (response: NextResponse): NextResponse => {
  response.headers.set("Vary", withVaryAccept(response.headers.get("Vary")));
  return response;
};

/** Mirrors the markdown matcher's `has`: only those requests are negotiated. */
const namesMarkdown = (accept: string | null) =>
  accept?.toLowerCase().includes("markdown") ?? false;

export const proxy = (request: NextRequest) => {
  const { pathname } = request.nextUrl;
  const accept = request.headers.get("accept");
  // Only pages with two representations negotiate; the app and sign-in pages are HTML only and
  // fall through to the usual handling (auth redirect, then the page).
  const negotiated = namesMarkdown(accept) && hasMarkdownVersion(pathname);
  const chosen = negotiated ? negotiateMediaType(accept) : "text/html";

  if (chosen === "text/markdown") {
    const url = request.nextUrl.clone();
    url.pathname = `${MARKDOWN_ROUTE_PREFIX}${pathname === "/" ? "" : pathname}`;
    return applyVary(NextResponse.rewrite(url));
  }

  // The client accepts nothing this site produces — the one case RFC 9110
  // wants a 406 for. A missing or wildcard Accept never lands here.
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
    return NextResponse.redirect(new URL(loginPathFor(pathname), request.url));
  }

  return negotiated ? applyVary(NextResponse.next()) : NextResponse.next();
};

/**
 * The protected pages always invoke it, for the auth check: the app's entry, and a workspace's
 * pages, whose first segment has a slug's shape (`WORKSPACE_SLUG_SOURCE`, repeated here as a
 * literal since Next reads the matcher statically). `:path*` is zero or more segments, so each
 * entry covers its page itself too (`/workspaces`, a workspace's home). Otherwise only an
 * `Accept` that names markdown invokes the proxy, so plain HTML views
 * never pay for an invocation. An `Accept` naming neither representation (say
 * `application/pdf`) therefore gets HTML rather than 406, which RFC 9110
 * §12.5.1 allows.
 *
 * Next compiles a `has` value to an anchored, case-sensitive RegExp, and Vercel
 * to its own route regex, so case-insensitivity is spelled out per character
 * rather than with an inline flag neither engine is guaranteed to support.
 * Next internals, the API, and files with a single representation are skipped: the metadata
 * files (`app/favicon.ico`, `icon.svg`, `apple-icon.png`, `manifest.ts`, robots, sitemap, the
 * Open Graph image) and the install icons in `public/favicon/`.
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
