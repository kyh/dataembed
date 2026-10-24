import { buildHomeGraph } from "@/lib/agent/structured-data";
import { ogVideoTags, pageMetadata } from "@/lib/page-metadata";

import { Feature1 } from "./_components/feature-1";
import { Feature2 } from "./_components/feature-2";
import { Hero } from "./_components/hero";
import { JsonLd } from "./_components/json-ld";
import { Pricing } from "./_components/pricing";
import { SearchProviders } from "./_components/search-providers";

export const metadata = pageMetadata({
  description:
    "Describe a webset in plain English and get a verified, structured dataset back. Multi-provider search, cited evidence, CSV/JSON export. An alternative to Exa Websets.",
  path: "/",
  title: "Search the web like a database",
  videos: ogVideoTags,
});

const Page = () => (
  <>
    <JsonLd node={buildHomeGraph()} />
    <Hero />
    <Feature1 />
    <Feature2 />
    <SearchProviders />
    <Pricing />
  </>
);

export default Page;
