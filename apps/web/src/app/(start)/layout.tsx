import { BASE_THEME } from "@repo/contract/theme/resolve-theme";
import { themeStyleOf } from "@repo/contract/theme/theme-style";
import { Logo } from "@repo/ui/components/logo";
import type { Metadata } from "next";
import Link from "next/link";

import { noIndex } from "#/lib/page-metadata.ts";

export const metadata: Metadata = { robots: noIndex };

const BASE_STYLE = themeStyleOf(BASE_THEME.theme);

const Layout = (props: LayoutProps<"/">) => (
  <main className="relative flex h-dvh flex-col">
    <style>{BASE_STYLE}</style>
    <Link href="/" aria-label="Dataembed" className="absolute top-5 left-5 z-1">
      <Logo className="size-5" />
    </Link>
    {props.children}
  </main>
);

export default Layout;
