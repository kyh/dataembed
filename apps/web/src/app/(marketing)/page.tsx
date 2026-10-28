import { JsonLd } from "@/lib/agent/json-ld";
import { HOME_GRAPH } from "@/lib/agent/structured-data";
import { pageMetadata } from "@/lib/page-metadata";

import { AgentsSection } from "./_components/agents-section";
import { Features } from "./_components/features";
import { GetStarted } from "./_components/get-started";
import { Hero } from "./_components/hero";
import { HowItWorks } from "./_components/how-it-works";

export const metadata = pageMetadata({
  description:
    "An AI-native CRM you can rebuild: records in your own Postgres, objects and fields you shape, AI columns with evidence, the built-in copilot or your own agent over MCP, and features as plugins.",
  path: "/",
  title: "The CRM you can rebuild",
});

const Page = () => (
  <>
    <JsonLd node={HOME_GRAPH} />
    <Hero />
    <Features />
    <HowItWorks />
    <AgentsSection />
    <GetStarted />
  </>
);

export default Page;
