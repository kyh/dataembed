import { PageHeader } from "#/components/app/page-header.tsx";
import { SettingsNav } from "#/components/settings/settings-nav.tsx";

const Layout = (props: LayoutProps<"/[workspace]/settings">) => (
  <>
    <PageHeader title="Settings" tab={{ section: "settings", title: "Settings" }} />
    <SettingsNav />
    <div className="flex min-h-0 flex-1 flex-col">{props.children}</div>
  </>
);

export default Layout;
