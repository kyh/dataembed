import { cn } from "cn";
import type { StaticImageData } from "next/image";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { Text, TwoTone } from "#/components/site/text.tsx";

import ask from "../_assets/ask.webp";
import pickView from "../_assets/pick-view.webp";
import source from "../_assets/source.webp";
import { AppShot } from "./app-shot.tsx";
import { Grid } from "./grid.tsx";
import { Wrapper } from "./wrapper.tsx";

interface Row {
  title: string;
  subtitle: string;
  description: string;
  shot: StaticImageData;
  alt: string;
  shotClassName: string;
  bleeds: boolean;
}

const ROWS: Row[] = [
  {
    alt: "Pick a view: a list of ways to see the power projects, beside a sketch of the one pointed at",
    description:
      "A map if your records have places, a timeline if they have dates, a board if they have stages. You only see the views that fit. Switch to other data and keep the view, or keep the data and try another view.",
    shot: pickView,
    bleeds: false,
    shotClassName: "w-full",
    subtitle: "Only the ones that fit your data",
    title: "Pick a view",
  },
  {
    alt: "A dashboard of food recalls with the chat bar open over it, asked what's behind the Class I recalls, and the copilot's answer: undeclared allergens and salmonella, 14 each",
    description:
      "One chat bar sits at the bottom of every page. Ask it to find a record, change a hundred, or build a dashboard with filters and charts. The copilot sees the page you're on, and its answer opens right there.",
    shot: ask,
    bleeds: false,
    shotClassName: "w-full",
    subtitle: "The same bar under every view",
    title: "Ask in plain words",
  },
  {
    alt: "Where's this from: the SQL behind a number, the values it ran with and the row it returned",
    description:
      "Right-click any part and choose Where's this from? to see the SQL it ran, the values it ran with and the first rows it got back. Nothing is a black box, and the numbers your team argues about have a source.",
    shot: source,
    bleeds: true,
    shotClassName: "w-[80%] rounded-b-none",
    subtitle: "The SQL and rows behind any number",
    title: "Check where it comes from",
  },
];

/** Pick a view, ask, check: a row each, beside a screenshot of it. */
export const Features = () => (
  <section id="features">
    <Wrapper className="py-24">
      <Grid>
        <Text tag="h2" variant="displaySM" className="col-span-12 text-balance lg:col-span-6">
          <TwoTone lead="Connect your data." rest="Then pick how you want to see it." />
        </Text>
      </Grid>
      <div className="mt-12 flex flex-col gap-6">
        {ROWS.map((row, index) => (
          <Grid key={row.title} className="bg-muted gap-y-2 rounded-xl p-2">
            <div
              className={cn(
                "col-span-12 flex flex-col justify-between gap-y-24 p-6 lg:col-span-5",
                index % 2 === 1 && "lg:order-last",
              )}
            >
              <Text tag="h3" variant="textXL">
                <TwoTone lead={row.title} rest={row.subtitle} />
              </Text>
              <Text tone="muted" className="max-w-sm text-pretty">
                {row.description}
              </Text>
            </div>
            <ShaderPanel
              seed={index + 4}
              bleed={row.bleeds ? "corner" : "none"}
              corners="inner"
              className={cn(
                "col-span-12 lg:col-span-7 lg:h-112",
                row.bleeds && "h-96 items-start justify-start",
              )}
            >
              <AppShot
                src={row.shot}
                alt={row.alt}
                sizes="(min-width: 64rem) 50vw, 100vw"
                className={cn("relative h-auto", row.shotClassName)}
              />
            </ShaderPanel>
          </Grid>
        ))}
      </div>
    </Wrapper>
  </section>
);
