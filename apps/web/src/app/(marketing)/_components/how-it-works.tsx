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
    detail: "A map, a timeline, a board, a table, a SQL editor: whichever fit your data.",
    title: "Pick a view",
  },
  {
    detail:
      "Tell the chat bar what to find, change or build. Or right-click any part and change just that.",
    title: "Ask",
  },
  {
    detail:
      "How you shape it is yours alone until an admin saves it for everyone. Your own AI agent can work in it too.",
    title: "Make it yours",
  },
];

const SURFACES = ["Pages", "Copilot", "MCP", "/api/v1"];

const Down = () => <ArrowDownIcon className="text-muted-foreground mx-auto my-2 size-4" />;

const ArchitectureStill = () => (
  <MockCard className="w-80">
    <span className="text-muted-foreground text-xs">Every surface</span>
    <span className="mt-2 grid grid-cols-4 gap-1 font-mono text-2xs">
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
          <Text tag="h2" variant="displaySM" className="text-balance">
            <TwoTone lead="How it works." rest="Connect, pick a view, ask." />
          </Text>
          <Text variant="textSM" tone="muted" className="mt-6 text-pretty">
            Connect your Postgres, or try it on a demo database, and every table is ready to open in
            a view. Dataembed keeps your pages, views and an activity log, never a copy of your
            records, and never changes your schema.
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
                <Text tag="h3" tone="foreground" className="mt-2">
                  {step.title}
                </Text>
                <Text variant="textSM" tone="muted" className="mt-2 text-pretty">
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
