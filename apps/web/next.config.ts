import type { NextConfig } from "next";
import { createMDX } from "fumadocs-mdx/next";
import { withEve } from "eve/next";

import { WORKSPACE_SLUG_SOURCE } from "@repo/contract/workspace/workspace-paths";

const withMDX = createMDX();

/**
 * `next dev` spawns eve with a PORT of its own, so eve's process can't tell the app's origin from
 * PORT. It inherits this environment, set here before the spawn: `auth/app-url.ts` reads it.
 * `next start` spawns nothing (`withEve` spawns from `rewrites()`, which only `next dev` calls at
 * runtime), so the `start:eve` script names the origin for an eve run beside it.
 */
process.env.APP_ORIGIN = `http://localhost:${process.env.PORT ?? "3000"}`;

/**
 * On every response. No page may be framed (clickjacking: the app has one-click writes and
 * deletes); `frame-ancestors` is the only CSP directive, so Next's inline scripts keep working.
 */
const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
];

const config: NextConfig = {
  /**
   * `next dev` would add a block pointing agents at Next's bundled docs to `apps/web/AGENTS.md`, a
   * file of its own; this repo's agent guidance is the root `AGENTS.md` and `CLAUDE.md`.
   */
  agentRules: false,
  cacheComponents: true,
  headers: () => Promise.resolve([{ headers: SECURITY_HEADERS, source: "/:path*" }]),
  partialPrefetching: true,
  // A workspace's settings open on their first section, General: answered before anything
  // renders (the destination gates itself).
  redirects: () =>
    Promise.resolve([
      {
        destination: "/:workspace/settings/workspace",
        permanent: false,
        source: `/:workspace(${WORKSPACE_SLUG_SOURCE})/settings`,
      },
    ]),
};

export default withEve(withMDX(config));
