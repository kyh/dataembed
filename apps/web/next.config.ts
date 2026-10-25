import type { NextConfig } from "next";
import { createMDX } from "fumadocs-mdx/next";
import { withEve } from "eve/next";

type ImageConfig = NonNullable<NextConfig["images"]>;
type RemotePatterns = NonNullable<ImageConfig["remotePatterns"]>;

const IS_PRODUCTION = process.env.NODE_ENV === "production";

const getRemotePatterns = (): RemotePatterns => {
  if (IS_PRODUCTION) {
    return [];
  }
  return [
    { hostname: "127.0.0.1", protocol: "http" },
    { hostname: "localhost", protocol: "http" },
  ];
};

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

const config: NextConfig = {
  /** next dev rewrites AGENTS.md/CLAUDE.md when it detects an agent; we own those files */
  agentRules: false,
  cacheComponents: true,
  images: {
    localPatterns: [{ pathname: "/assets/**" }],
    remotePatterns: getRemotePatterns(),
  },
  pageExtensions: ["js", "jsx", "md", "mdx", "ts", "tsx"],
  partialPrefetching: true,
  transpilePackages,
};

export default withEve(withMDX(config));
