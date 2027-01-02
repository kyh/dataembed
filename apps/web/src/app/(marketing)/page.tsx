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
import { Tailored } from "./_components/tailored.tsx";

export const metadata = pageMetadata({
  description:
    "Connect your data and generate an app that fits the way you work. Pick a map, a timeline, a board or a dashboard, ask for changes from one chat bar, and edit your records with Undo. Open source.",
  path: "/",
  title: "Tailored Software",
});

const Page = () => (
  <>
    <JsonLd node={HOME_GRAPH} />
    <Hero />
    <Tailored />
    <Features />
    <Stats />
    <Examples />
    <Changes />
    <HowItWorks />
    <AgentsSection />
    <Compare />
    <Faq />
    <GetStarted />
  </>
);

export default Page;
