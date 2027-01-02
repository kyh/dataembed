import { Logo } from "@repo/ui/components/logo";
import { DocsLayout } from "fumadocs-ui/layouts/docs";

import { source } from "#/lib/source.ts";

const Layout = ({ children }: LayoutProps<"/docs">) => (
  <DocsLayout
    tree={source.pageTree}
    nav={{
      title: (
        <>
          <Logo width={24} height={24} />
          <span className="sr-only">Dataembed</span>
        </>
      ),
    }}
  >
    {children}
  </DocsLayout>
);

export default Layout;
