import { privacyPage } from "@/lib/agent/site-pages";
import { EmailContact, ProsePageView, prosePageMetadata } from "../_components/prose-page";

export const metadata = prosePageMetadata(privacyPage);

const Page = () => (
  <ProsePageView page={privacyPage}>
    <EmailContact />
  </ProsePageView>
);

export default Page;
