import { SettingsSectionSkeleton } from "@/components/settings/settings-nav";

// Every page's own folder re-exports this: a parent's loading.tsx doesn't cover a navigation
// between its children, so `next dev` reports that page as blocking.
const Loading = () => <SettingsSectionSkeleton />;

export default Loading;
