import { cn } from "cn";
import type { StaticImageData } from "next/image";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { Text, TwoTone } from "#/components/site/text.tsx";

import ask from "../_assets/ask.webp";
import filtered from "../_assets/filtered.webp";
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
}

const ROWS: Row[] = [
  {
    alt: "The copilot beside a dashboard of food recalls, asked to add the recalls still ongoing beside the share finished",
    description:
      "Describe the dashboard you want and the copilot builds it from your tables: numbers with their change from before, charts, funnels, maps and tables. Right-click any part and ask for a change, and only that part is rebuilt.",
    shot: ask,
    shotClassName: "w-[150%] rounded-r-none",
    subtitle: "The copilot builds it from your tables",
    title: "Ask in plain words",
  },
  {
    alt: "The same dashboard filtered to undeclared allergens, each number showing its change from the 90 days before",
    description:
      "Pick a period or a kind of recall, and the numbers and charts that use it follow. Turn on Compare to see the change from the period before. Each part reads your tables when you open it, so there is nothing to sync.",
    shot: filtered,
    shotClassName: "w-[120%] rounded-r-none",
    subtitle: "Filter the whole page at once",
    title: "Interactive by default",
  },
  {
    alt: "Where's this from: the SQL behind a number, the values it ran with and the row it returned",
    description:
      "Right-click any part and choose Where's this from? to see the SQL it ran, the values it ran with and the first rows it got back. Nothing is a black box, and the numbers your team argues about have a source.",
    shot: source,
    shotClassName: "w-[80%]",
    subtitle: "The SQL and rows behind any number",
    title: "Check where it comes from",
  },
];

/** Ask, filter, check: a row each, beside a screenshot of it. */
export const Features = () => (
  <section id="features">
    <Wrapper className="py-24">
      <Grid>
        <Text
          tag="h2"
          variant="displaySM"
          className="col-span-12 font-medium tracking-tight text-balance lg:col-span-6"
        >
          <TwoTone
            lead="Say you want a dashboard."
            rest="Ask for it, filter it, check every number."
          />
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
              <Text tag="h3" variant="textXL" className="tracking-tight">
                <TwoTone lead={row.title} rest={row.subtitle} />
              </Text>
              <Text className="text-muted-foreground max-w-sm text-pretty">{row.description}</Text>
            </div>
            <ShaderPanel
              seed={index + 4}
              className="col-span-12 h-96 items-start justify-start rounded-lg pr-0 pb-0 lg:col-span-7 lg:h-112"
            >
              <AppShot
                src={row.shot}
                alt={row.alt}
                sizes="(min-width: 64rem) 60vw, 120vw"
                className={cn("relative h-auto max-w-none rounded-b-none", row.shotClassName)}
              />
            </ShaderPanel>
          </Grid>
        ))}
      </div>
    </Wrapper>
  </section>
);
