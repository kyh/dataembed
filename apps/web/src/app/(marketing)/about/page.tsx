import { ProsePageView, prosePageMetadata } from "../_components/prose-page";

export const metadata = prosePageMetadata("/about");

const Page = () => <ProsePageView path="/about" />;

export default Page;
