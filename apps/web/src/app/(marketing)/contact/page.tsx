import { getProsePage } from "@/lib/source";
import { ProsePageView, prosePageMetadata } from "../_components/prose-page";

const page = getProsePage("/contact");

export const metadata = prosePageMetadata(page);

const Page = () => <ProsePageView page={page} />;

export default Page;
