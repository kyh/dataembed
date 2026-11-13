import { SiteTheme } from "@/components/site/site-theme";

import { Footer } from "./_components/footer";
import { Header } from "./_components/header";

const Layout = (props: LayoutProps<"/">) => (
  <SiteTheme className="flex min-h-svh flex-col">
    <Header />
    <main className="flex-1">{props.children}</main>
    <Footer />
  </SiteTheme>
);

export default Layout;
