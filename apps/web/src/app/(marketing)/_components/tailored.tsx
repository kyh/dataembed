import { cn } from "cn";
import type { StaticImageData } from "next/image";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { Text, TwoTone } from "#/components/site/text.tsx";

import cityPhone from "../_assets/tailored-city-phone.webp";
import city from "../_assets/tailored-city.webp";
import crew from "../_assets/tailored-crew.webp";
import { AppShot } from "./app-shot.tsx";
import { Grid } from "./grid.tsx";
import { Wrapper } from "./wrapper.tsx";

interface App {
  title: string;
  description: string;
  shot: StaticImageData;
  phone?: { shot: StaticImageData; alt: string };
  alt: string;
  sizes: string;
  className: string;
  panelClassName?: string;
  shotClassName?: string;
}

const APPS: App[] = [
  {
    alt: "A light green app for a tree crew: a map with one fallen branch marked, its street and cross streets in large type, a big Cleared button beside Skip, and the next trees below",
    className: "lg:col-span-5",
    description:
      "One tree at a time: where it is, a button for when it's cleared, and what's next.",
    panelClassName: "aspect-square h-auto sm:aspect-auto sm:h-128 lg:h-0 lg:grow",
    shot: crew,
    shotClassName: "sm:max-w-md lg:max-w-none",
    sizes: "(min-width: 64rem) 40vw, 100vw",
    title: "For a tree crew in Brooklyn",
  },
  {
    alt: "A dark app for the whole city: 16,660 reports, 1,777 still open, a map of New York with a dot for each report, and charts of open reports by borough, reports each week and the most reported problems",
    className: "lg:col-span-7",
    description:
      "Every report at once, the crew's trees included: what came in, what's still open, and in which borough.",
    phone: {
      alt: "The city app on a phone: 16,660 reports, 1,777 still open, and a map of New York with a dot for each report",
      shot: cityPhone,
    },
    shot: city,
    shotClassName: "outline-foreground/10",
    sizes: "(min-width: 64rem) 56vw, 100vw",
    title: "For someone watching the whole city",
  },
];

/** One real dataset as two apps that look nothing alike: what tailored means, shown. */
export const Tailored = () => (
  <section>
    <Wrapper className="py-24">
      <Grid className="items-end gap-y-6">
        <Text
          tag="h2"
          variant="displaySM"
          className="col-span-12 font-medium tracking-tight text-balance lg:col-span-6"
        >
          <TwoTone lead="Same data." rest="Two jobs, two different apps." />
        </Text>
        <Text className="text-muted-foreground col-span-12 text-pretty lg:col-span-4 lg:col-start-9">
          16,660 problems with New York&apos;s streets, sidewalks and trees, reported over eight
          weeks. Both apps run on the same records, so when the crew clears a tree, the city&apos;s
          open count drops.
        </Text>
      </Grid>
      <Grid tag="ul" className="mt-12 gap-y-12">
        {APPS.map((app, index) => (
          <li key={app.title} className={cn("col-span-12 flex flex-col", app.className)}>
            <ShaderPanel
              seed={index + 18}
              className={cn("items-start pb-0 sm:px-8 sm:pt-8", app.panelClassName)}
            >
              <AppShot
                src={app.shot}
                alt={app.alt}
                sizes={app.sizes}
                className={cn(
                  "relative h-auto w-full rounded-b-none",
                  app.phone && "max-sm:hidden",
                  app.shotClassName,
                )}
              />
              {app.phone && (
                <AppShot
                  src={app.phone.shot}
                  alt={app.phone.alt}
                  sizes="100vw"
                  className={cn(
                    "relative h-auto w-full rounded-b-none sm:hidden",
                    app.shotClassName,
                  )}
                />
              )}
            </ShaderPanel>
            <Text tag="h3" className="text-foreground mt-6">
              {app.title}
            </Text>
            <Text variant="textSM" className="text-muted-foreground mt-2 max-w-sm text-pretty">
              {app.description}
            </Text>
          </li>
        ))}
      </Grid>
      <Text variant="textSM" className="text-muted-foreground mt-12">
        Real reports from{" "}
        <a
          href="https://data.cityofnewyork.us/Social-Services/311-Service-Requests-from-2020-to-Present/erm2-nwe9"
          className="text-foreground hover:text-muted-foreground underline duration-200"
        >
          NYC Open Data, 311 Service Requests
        </a>
        , October 26 to December 20, 2026. New York City isn&apos;t affiliated with Dataembed.
      </Text>
    </Wrapper>
  </section>
);
