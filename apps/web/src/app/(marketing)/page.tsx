import type { Metadata } from "next";

import { buildHomeGraph } from "@/lib/agent/structured-data";

import { AgentsSection } from "./_components/agents-section";
import { Features } from "./_components/features";
import { GetStarted } from "./_components/get-started";
import { Hero } from "./_components/hero";
import { HowItWorks } from "./_components/how-it-works";
import { JsonLd } from "./_components/json-ld";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  description:
    "An AI-native CRM you can rebuild: records in your own Postgres, objects and fields you shape, AI columns with evidence, the built-in copilot or your own agent over MCP, and features as plugins.",
  title: "The CRM you can rebuild",
};

const Page = () => (
  <>
    <JsonLd node={buildHomeGraph()} />
    <Hero />
    <Features />
    <HowItWorks />
    <AgentsSection />
    <GetStarted />
  </>
);

export default Page;
