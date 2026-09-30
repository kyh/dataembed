import { termsPage } from "@/lib/agent/site-pages";
import { GithubIssuesContact, ProsePageView, prosePageMetadata } from "../_components/prose-page";

export const metadata = prosePageMetadata(termsPage);

const Page = () => (
  <ProsePageView page={termsPage}>
    <GithubIssuesContact />
  </ProsePageView>
);

export default Page;
