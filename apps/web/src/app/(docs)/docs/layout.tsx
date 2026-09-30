import type { ReactNode } from "react";
import { Logo } from "@repo/ui/components/logo";
import { DocsLayout } from "fumadocs-ui/layouts/docs";

import { source } from "@/lib/source";

const Layout = ({ children }: { children: ReactNode }) => (
  <DocsLayout tree={source.pageTree} nav={{ title: <Logo width={24} height={24} /> }}>
    {children}
  </DocsLayout>
);

export default Layout;
