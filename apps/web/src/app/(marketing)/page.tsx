import { JsonLd } from "#/lib/agent/json-ld.tsx";
import { HOME_GRAPH } from "#/lib/agent/structured-data.ts";
import { pageMetadata } from "#/lib/page-metadata.ts";

import { AgentsSection } from "./_components/agents-section.tsx";
import { Changes } from "./_components/changes.tsx";
import { Compare } from "./_components/compare.tsx";
import { Faq } from "./_components/faq.tsx";
import { Features } from "./_components/features.tsx";
import { GetStarted } from "./_components/get-started.tsx";
import { Hero } from "./_components/hero.tsx";
import { HowItWorks } from "./_components/how-it-works.tsx";
import { Stats } from "./_components/stats.tsx";

export const metadata = pageMetadata({
  description:
    "Open source. Connect your Postgres, ask a question in plain words and get a live dashboard with filters, the change from before and the SQL behind every number. Then edit the records behind it, with Undo.",
  path: "/",
  title: "Ask your Postgres anything",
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
    <Compare />
    <Faq />
    <GetStarted />
  </>
);

export default Page;
