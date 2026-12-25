import { JsonLd } from "#/lib/agent/json-ld.tsx";
import { HOME_GRAPH } from "#/lib/agent/structured-data.ts";
import { pageMetadata } from "#/lib/page-metadata.ts";

import { AgentsSection } from "./_components/agents-section.tsx";
import { Changes } from "./_components/changes.tsx";
import { Compare } from "./_components/compare.tsx";
import { Examples } from "./_components/examples.tsx";
import { Faq } from "./_components/faq.tsx";
import { Features } from "./_components/features.tsx";
import { GetStarted } from "./_components/get-started.tsx";
import { Hero } from "./_components/hero.tsx";
import { HowItWorks } from "./_components/how-it-works.tsx";
import { Stats } from "./_components/stats.tsx";

export const metadata = pageMetadata({
  description:
    "Open source. Connect your Postgres and ask for the app you want to work in: boards, pages and live dashboards on your own rows. Edit records with Undo, and reshape any of it, for yourself or your team.",
  path: "/",
  title: "Malleable software on your own data",
});

const Page = () => (
  <>
    <JsonLd node={HOME_GRAPH} />
    <Hero />
    <Stats />
    <Examples />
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
