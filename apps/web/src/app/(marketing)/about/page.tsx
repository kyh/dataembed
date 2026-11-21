import { SitePageView, sitePageMetadata } from "../_components/site-page-view";

export const metadata = sitePageMetadata("/about");

const Page = () => <SitePageView path="/about" />;

export default Page;
