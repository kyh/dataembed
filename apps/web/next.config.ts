import type { NextConfig } from "next";
import { createMDX } from "fumadocs-mdx/next";
import { withEve } from "eve/next";

const transpilePackages = [
  "@repo/contract",
  "@repo/service",
  "@repo/db",
  "@repo/ui",
  "@repo/datagrid",
  "@repo/plugin-sdk",
  "@repo/plugin-ai-enrich",
  "@repo/plugin-copilot-instructions",
  "@repo/plugin-web-search",
];

const withMDX = createMDX();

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
  /** next dev rewrites AGENTS.md/CLAUDE.md when it detects an agent; we own those files */
  agentRules: false,
  cacheComponents: true,
  headers: () => Promise.resolve([{ headers: SECURITY_HEADERS, source: "/:path*" }]),
  partialPrefetching: true,
  transpilePackages,
};

export default withEve(withMDX(config));
