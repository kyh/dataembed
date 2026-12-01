import type { Viewport } from "next";

import { SiteTheme } from "#/components/site/site-theme.tsx";

import { Footer } from "./_components/footer.tsx";
import { Header } from "./_components/header.tsx";

export const viewport: Viewport = { themeColor: "#f8f7f4" };

const Layout = (props: LayoutProps<"/">) => (
  <SiteTheme className="flex min-h-svh flex-col">
    <Header />
    <main className="flex-1">{props.children}</main>
    <Footer />
  </SiteTheme>
);

export default Layout;
