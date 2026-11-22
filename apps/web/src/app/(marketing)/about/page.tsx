import { SitePage, sitePageMetadata } from "../_components/site-page";

export const metadata = sitePageMetadata("/about");

const Page = () => <SitePage path="/about" />;

export default Page;
