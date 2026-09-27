import type { Metadata } from "next";

import { buildHomeGraph } from "@/lib/agent/structured-data";

import { Feature1 } from "./_components/feature-1";
import { Feature2 } from "./_components/feature-2";
import { Hero } from "./_components/hero";
import { JsonLd } from "./_components/json-ld";
import { Pricing } from "./_components/pricing";
import { SearchProviders } from "./_components/search-providers";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  description:
    "Describe a webset in plain English and get a verified, structured dataset back. Multi-provider search, cited evidence, CSV/JSON export. The open source alternative to Exa Websets.",
  title: "Search the web like a database",
};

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
