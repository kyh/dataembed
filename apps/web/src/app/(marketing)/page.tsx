import { JsonLd } from "#/lib/agent/json-ld.tsx";
import { HOME_GRAPH } from "#/lib/agent/structured-data.ts";
import { pageMetadata } from "#/lib/page-metadata.ts";

import { AgentsSection } from "./_components/agents-section.tsx";
import { Changes } from "./_components/changes.tsx";
import { Features } from "./_components/features.tsx";
import { GetStarted } from "./_components/get-started.tsx";
import { Hero } from "./_components/hero.tsx";
import { HowItWorks } from "./_components/how-it-works.tsx";
import { Stats } from "./_components/stats.tsx";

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
