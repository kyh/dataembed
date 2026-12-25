import { ArrowDownIcon } from "lucide-react";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { Text, TwoTone } from "#/components/site/text.tsx";

import { Grid } from "./grid.tsx";
import { MockCard } from "./mock-card.tsx";
import { Wrapper } from "./wrapper.tsx";

const STEPS = [
  {
    detail: "Your Postgres over verified TLS, or a demo database to start.",
    title: "Connect",
  },
  {
    detail: "Describe a page, a board or a dashboard and the copilot builds it from your tables.",
    title: "Ask",
  },
  {
    detail:
      "Change any part by hand or by asking. It's yours until an admin saves it for everyone.",
    title: "Shape",
  },
  {
    detail: "Edit your records with Undo, or connect your own AI agent to do it.",
    title: "Work",
  },
];

const SURFACES = ["Pages", "Copilot", "MCP", "/api/v1"];

const Down = () => <ArrowDownIcon className="text-muted-foreground mx-auto my-2 size-4" />;

const ArchitectureStill = () => (
  <MockCard className="w-80">
    <span className="text-muted-foreground text-xs">Every surface</span>
    <span className="mt-2 grid grid-cols-4 gap-1 font-mono text-[11px]">
      {SURFACES.map((surface) => (
        <span
          key={surface}
          className="bg-muted text-foreground flex h-7 items-center justify-center rounded-md"
        >
          {surface}
        </span>
      ))}
    </span>
    <Down />
    <span className="bg-foreground text-background flex flex-col items-center rounded-lg p-3 text-sm">
      Record service
      <span className="text-background/70 text-xs">scopes · validation · activity log</span>
    </span>
    <Down />
    <span className="grid grid-cols-2 gap-1 text-xs">
      <span className="bg-muted text-foreground flex h-9 items-center justify-center rounded-lg">
        Your Postgres
      </span>
      <span className="border-border text-muted-foreground flex h-9 items-center justify-center rounded-lg border border-dashed">
        Plugins
      </span>
    </span>
  </MockCard>
);

/** The architecture in one still (every surface, one service, your database), then four steps. */
export const HowItWorks = () => (
  <section id="how-it-works">
    <Wrapper className="py-24">
      <Grid className="gap-y-12">
        <div className="col-span-12 lg:col-span-3">
          <Text tag="h2" variant="displaySM" className="font-medium tracking-tight text-balance">
            <TwoTone lead="How it works." rest="Connect, ask, shape, work." />
          </Text>
          <Text variant="textSM" className="text-muted-foreground mt-6 text-pretty">
            Connect your Postgres and every table is browsable at once, or try it on a demo
            database. Dataembed keeps your pages, views and an activity log, never a copy of your
            rows, and never changes your schema.
          </Text>
        </div>
        <div className="col-span-12 lg:col-span-9">
          <figure>
            <figcaption className="sr-only">
              Pages, the copilot, MCP clients and the REST API all call one record service, which
              reads and writes your Postgres and runs plugins.
            </figcaption>
            <ShaderPanel seed={7} className="h-112">
              <ArchitectureStill />
            </ShaderPanel>
          </figure>
          <ol className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((step, index) => (
              <li key={step.title}>
                <span className="text-muted-foreground text-sm tabular-nums">0{index + 1}</span>
                <Text tag="h3" className="text-foreground mt-2">
                  {step.title}
                </Text>
                <Text variant="textSM" className="text-muted-foreground mt-2 text-pretty">
                  {step.detail}
                </Text>
              </li>
            ))}
          </ol>
        </div>
      </Grid>
    </Wrapper>
  </section>
);
