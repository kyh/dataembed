import { cn } from "cn";
import type { StaticImageData } from "next/image";
import Link from "next/link";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { siteButtonVariants } from "#/components/site/site-button.ts";
import { Text, TwoTone } from "#/components/site/text.tsx";

import dealflow from "../_assets/demo-dealflow.webp";
import orderOps from "../_assets/demo-order-ops.webp";
import sales from "../_assets/demo-sales.webp";
import supportDesk from "../_assets/demo-support-desk.webp";
import { AppShot } from "./app-shot.tsx";
import { Grid } from "./grid.tsx";
import { Wrapper } from "./wrapper.tsx";

interface Example {
  title: string;
  description: string;
  shot: StaticImageData;
  alt: string;
}

const EXAMPLES: Example[] = [
  {
    alt: "The Support desk demo: tickets on a board in New, Open and Pending columns, each card with its priority, channel, customer and assignee",
    description:
      "Tickets on a board by status, and a page on how long the queue is and who holds it.",
    shot: supportDesk,
    title: "Support desk",
  },
  {
    alt: "The Order ops demo: a Fulfilment page with revenue, orders, average order and orders to ship, a chart of revenue by week and orders by status",
    description: "What came in, what still has to ship and what's running low, for an online shop.",
    shot: orderOps,
    title: "Order ops",
  },
  {
    alt: "The Sales demo: deals on a board in Lead, Qualified and Proposal columns, each card with its amount, close date, owner and company",
    description: "Deals on a board by stage, a pipeline review and a page for every account.",
    shot: sales,
    title: "Sales",
  },
  {
    alt: "The Dealflow demo: a page with deals in play, new deals and money invested, a chart of deals by status and where deals come from",
    description: "A venture fund's deals, from sourced to invested, with the founders behind them.",
    shot: dealflow,
    title: "Dealflow",
  },
];

/** The four demos, as proof that one set of pieces makes very different apps. */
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
            Four demos, all made from the same views, charts and pages you get. Open one in your
            workspace, edit its records, and ask the copilot to change anything about it.
          </Text>
          <Link
            href="/docs/data-sources#demo-databases"
            className={cn(siteButtonVariants({ variant: "muted" }), "mt-6")}
          >
            About the demos
          </Link>
        </div>
      </Grid>
      <Grid tag="ul" className="mt-12 gap-y-12">
        {EXAMPLES.map((example, index) => (
          <li key={example.title} className="col-span-12 md:col-span-6">
            <ShaderPanel
              seed={index + 14}
              className="h-72 items-start justify-start pr-0 pb-0 sm:h-96"
            >
              <AppShot
                src={example.shot}
                alt={example.alt}
                sizes="(min-width: 48rem) 60vw, 120vw"
                className="relative h-auto w-[130%] max-w-none rounded-r-none rounded-b-none"
              />
            </ShaderPanel>
            <Text tag="h3" className="text-foreground mt-6">
              {example.title}
            </Text>
            <Text variant="textSM" className="text-muted-foreground mt-2 max-w-sm text-pretty">
              {example.description}
            </Text>
          </li>
        ))}
      </Grid>
    </Wrapper>
  </section>
);
