import { createMDX } from "fumadocs-mdx/next";
import { withEve } from "eve/next";

const IS_PRODUCTION = process.env.NODE_ENV === "production";

/** @returns {import("next").NextConfig["images"] extends infer T ? (T extends { remotePatterns?: infer R } ? NonNullable<R> : never) : never} */
const getRemotePatterns = () => {
  if (IS_PRODUCTION) return [];
  return [
    { protocol: "http", hostname: "127.0.0.1" },
    { protocol: "http", hostname: "localhost" },
  ];
};

const transpilePackages = ["@repo/api", "@repo/db", "@repo/ui", "@repo/datagrid"];

const withMDX = createMDX();

/** @type {import("next").NextConfig} */
const config = {
  pageExtensions: ["js", "jsx", "md", "mdx", "ts", "tsx"],
  transpilePackages,
  images: {
    remotePatterns: getRemotePatterns(),
    localPatterns: [{ pathname: "/assets/**" }],
  },
  /** We already do typechecking as a separate task in CI */
  typescript: { ignoreBuildErrors: true },
};

export default withEve(withMDX(config));
