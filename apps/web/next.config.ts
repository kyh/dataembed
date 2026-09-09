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

const transpilePackages = ["@repo/api", "@repo/db", "@repo/ui", "@repo/datagrid"];

const withMDX = createMDX();

const config: NextConfig = {
  /** next dev rewrites AGENTS.md/CLAUDE.md when it detects an agent; we own those files */
  agentRules: false,
  images: {
    localPatterns: [{ pathname: "/assets/**" }],
    remotePatterns: getRemotePatterns(),
  },
  pageExtensions: ["js", "jsx", "md", "mdx", "ts", "tsx"],
  transpilePackages,
  /** We already do typechecking as a separate task in CI */
  typescript: { ignoreBuildErrors: true },
};

export default withEve(withMDX(config));
