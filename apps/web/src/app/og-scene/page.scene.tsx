import type { Metadata } from "next";

import { WebsetScene } from "./_components/webset-scene";

/**
 * Served only while `OG_SCENE=1` adds `scene.tsx` to `pageExtensions`
 * (`next.config.ts`), which only `pnpm og:video` does: production builds never
 * see this route.
 */
export const metadata: Metadata = {
  robots: { follow: false, index: false },
  title: "og:video scene",
};

const Page = () => <WebsetScene />;

export default Page;
