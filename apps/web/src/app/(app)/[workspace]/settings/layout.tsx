import { PageTab } from "#/components/app/page-tab.tsx";
import { SettingsNav } from "#/components/settings/settings-nav.tsx";

const Layout = (props: LayoutProps<"/[workspace]/settings">) => (
  <>
    <PageTab icon="settings" section="settings" title="Settings" />
    <SettingsNav />
    <div className="flex min-h-0 flex-1 flex-col">{props.children}</div>
  </>
);

export default Layout;
