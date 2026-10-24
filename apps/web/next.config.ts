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
];

/**
 * `pnpm og:video` sets OG_SCENE=1 to serve the `page.scene.tsx` routes (the
 * og:video scene). Without it the extension isn't a page, so no other build
 * ever contains them.
 */
const PAGE_EXTENSIONS = ["js", "jsx", "md", "mdx", "ts", "tsx"];
const pageExtensions =
  process.env.OG_SCENE === "1" ? ["scene.tsx", ...PAGE_EXTENSIONS] : PAGE_EXTENSIONS;

const withMDX = createMDX();

const config: NextConfig = {
  /** next dev rewrites AGENTS.md/CLAUDE.md when it detects an agent; we own those files */
  agentRules: false,
  cacheComponents: true,
  images: {
    localPatterns: [{ pathname: "/assets/**" }],
    remotePatterns: getRemotePatterns(),
  },
  pageExtensions,
  partialPrefetching: true,
  transpilePackages,
};

export default withEve(withMDX(config));
