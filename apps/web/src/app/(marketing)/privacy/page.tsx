import { privacyPage } from "@/lib/agent/site-pages";
import { GithubIssuesContact, ProsePageView, prosePageMetadata } from "../_components/prose-page";

export const metadata = prosePageMetadata(privacyPage);

const Page = () => (
  <ProsePageView page={privacyPage}>
    <GithubIssuesContact />
  </ProsePageView>
);

export default Page;
