import { PUBLIC_DEMO_PATH, WORKSPACE_SLUG_SOURCE } from "@repo/contract/workspace/workspace-paths";
import { withEve } from "eve/next";
import { createMDX } from "fumadocs-mdx/next";
import type { NextConfig } from "next";

const withMDX = createMDX();

// WARNING: no page may be framed (one-click writes and deletes); keep frame-ancestors the only CSP directive so Next's inline scripts run.
const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
];

const config: NextConfig = {
  agentRules: false,
  cacheComponents: true,
  headers: () => [{ headers: SECURITY_HEADERS, source: "/:path*" }],
  partialPrefetching: true,
  redirects: () => [
    { destination: PUBLIC_DEMO_PATH, permanent: false, source: "/demo" },
    {
      destination: "/:workspace/settings/general",
      permanent: false,
      source: `/:workspace(${WORKSPACE_SLUG_SOURCE})/settings`,
    },
  ],
};

export default withEve(withMDX(config));
