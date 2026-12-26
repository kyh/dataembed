import type { StaticImageData } from "next/image";
import Link from "next/link";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { siteButtonVariants } from "#/components/site/site-button.ts";
import { Text, TwoTone } from "#/components/site/text.tsx";

import cityRequests from "../_assets/demo-city-requests.webp";
import foodRecalls from "../_assets/demo-food-recalls.webp";
import powerProjects from "../_assets/demo-power-projects.webp";
import spaceLaunches from "../_assets/demo-space-launches.webp";
import startupAwards from "../_assets/demo-startup-awards.webp";
import worldEconomy from "../_assets/demo-world-economy.webp";
import { AppShot } from "./app-shot.tsx";
import { Grid } from "./grid.tsx";
import { Wrapper } from "./wrapper.tsx";

interface Example {
  title: string;
  description: string;
  shot: StaticImageData;
  alt: string;
  href?: string;
}

const EXAMPLES: Example[] = [
  {
    alt: "The Power projects demo: power plants on a board in Planned, Permits pending and Approved columns, each card with its technology, capacity, online date and developer",
    description:
      "Large US power plants on a board by stage, with a page on what's being built and how late it runs.",
    shot: powerProjects,
    title: "Power projects",
  },
  {
    alt: "The City requests demo: a page with requests, how many are closed and the days it takes, a dot for each on a map of New York colored by borough, and requests by week",
    description:
      "Problems New Yorkers reported, as a map, a queue to work through and a crew's own list.",
    href: "/demo",
    shot: cityRequests,
    title: "City requests",
  },
  {
    alt: "The Food recalls demo: a page with recalls and products recalled this year, a chart of recalls by month and tiles of what went wrong",
    description:
      "The last year's US food recalls: what went wrong, how serious it is, what's ongoing.",
    shot: foodRecalls,
    title: "Food recalls",
  },
  {
    alt: "The Startup funding demo: a page with money awarded, the average grant, bars of money by topic and a chart of awards by month",
    description: "Startups with a federal research grant, and a board to shortlist them on.",
    shot: startupAwards,
    title: "Startup funding",
  },
  {
    alt: "The Space launches demo: a calendar of December 2026 with each day's rocket launches",
    description: "Three years of orbital launches on a calendar, by orbit, and what went wrong.",
    shot: spaceLaunches,
    title: "Space launches",
  },
  {
    alt: "The World economy demo: a page with people, life expectancy and unemployment, and a world map shaded by life expectancy",
    description: "Income, prices and life expectancy on a map, with a page for every country.",
    shot: worldEconomy,
    title: "World economy",
  },
];

/** The demos, as proof that one set of pieces makes very different apps. */
export const Examples = () => (
  <section id="examples">
    <Wrapper className="py-24">
      <Grid className="items-end gap-y-6">
        <Text
          tag="h2"
          variant="displaySM"
          className="col-span-12 font-medium tracking-tight text-balance lg:col-span-6"
        >
          <TwoTone lead="One set of pieces." rest="Whatever your work looks like." />
        </Text>
        <div className="col-span-12 lg:col-span-4 lg:col-start-9">
          <Text className="text-muted-foreground text-pretty">
            Six demos on real public data, all made from the same views, charts and pages you get.
            City requests is open to everyone. In your own workspace you also edit the records, and
            ask the copilot for changes.
          </Text>
          <div className="mt-6 flex flex-wrap gap-2">
            <Link href="/demo" className={siteButtonVariants()}>
              Open the live demo
            </Link>
            <Link
              href="/docs/data-sources#demo-databases"
              className={siteButtonVariants({ variant: "muted" })}
            >
              About the demos
            </Link>
          </div>
        </div>
      </Grid>
      <Grid tag="ul" className="mt-12 gap-y-12">
        {EXAMPLES.map((example, index) => (
          <li key={example.title} className="col-span-12 md:col-span-6 lg:col-span-4">
            <ShaderPanel seed={index + 14} className="h-72 items-start justify-start pr-0 pb-0">
              <AppShot
                src={example.shot}
                alt={example.alt}
                sizes="(min-width: 64rem) 46vw, (min-width: 48rem) 65vw, 130vw"
                className="relative h-auto w-[130%] max-w-none rounded-r-none rounded-b-none lg:w-[140%]"
              />
            </ShaderPanel>
            <Text tag="h3" className="text-foreground mt-6">
              {example.title}
            </Text>
            <Text variant="textSM" className="text-muted-foreground mt-2 max-w-sm text-pretty">
              {example.description}
            </Text>
            {example.href === undefined ? null : (
              <Link
                href={example.href}
                className="text-foreground hover:text-muted-foreground mt-2 inline-block text-sm underline duration-200"
              >
                Open the live demo
              </Link>
            )}
          </li>
        ))}
      </Grid>
    </Wrapper>
  </section>
);
