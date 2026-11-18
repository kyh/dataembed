import type { Viewport } from "next";

import { SiteTheme } from "@/components/site/site-theme";

import { Footer } from "./_components/footer";
import { Header } from "./_components/header";

export const viewport: Viewport = { themeColor: "#f8f7f4" };

const Layout = (props: LayoutProps<"/">) => (
  <SiteTheme className="flex min-h-svh flex-col">
    <Header />
    <main className="flex-1">{props.children}</main>
    <Footer />
  </SiteTheme>
);

export default Layout;
