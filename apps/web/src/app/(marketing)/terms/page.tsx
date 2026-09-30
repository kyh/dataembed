import { termsPage } from "@/lib/agent/site-pages";
import { EmailContact, ProsePageView, prosePageMetadata } from "../_components/prose-page";

export const metadata = prosePageMetadata(termsPage);

const Page = () => (
  <ProsePageView page={termsPage}>
    <EmailContact />
  </ProsePageView>
);

export default Page;
