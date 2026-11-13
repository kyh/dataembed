import { JsonLd } from "@/lib/agent/json-ld";
import { HOME_GRAPH } from "@/lib/agent/structured-data";
import { pageMetadata } from "@/lib/page-metadata";

import { AgentsSection } from "./_components/agents-section";
import { Changes } from "./_components/changes";
import { Features } from "./_components/features";
import { GetStarted } from "./_components/get-started";
import { Hero } from "./_components/hero";
import { HowItWorks } from "./_components/how-it-works";
import { Stats } from "./_components/stats";

export const metadata = pageMetadata({
  description:
    "A CRM that is a view on your Postgres: every table browsable and editable in place, an agent that can do anything you can (or yours over MCP), and views and plugins you change by asking.",
  path: "/",
  title: "The CRM you can rebuild",
});

const Page = () => (
  <>
    <JsonLd node={HOME_GRAPH} />
    <Hero />
    <Stats />
    <Features />
    <Changes />
    <HowItWorks />
    <AgentsSection />
    <GetStarted />
  </>
);

export default Page;
