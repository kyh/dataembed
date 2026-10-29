import { PageHeader } from "@/components/app/page-header";
import { SettingsNav } from "@/components/settings/settings-nav";

interface LayoutProps {
  children: React.ReactNode;
}

// Every settings page gates itself with requireMember; this layout only frames them.
const Layout = (props: LayoutProps) => (
  <>
    <PageHeader title="Settings" />
    <SettingsNav />
    <div className="flex min-h-0 flex-1 flex-col">{props.children}</div>
  </>
);

export default Layout;
