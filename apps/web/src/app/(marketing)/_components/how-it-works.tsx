import { sampleAvailable } from "@repo/service/sample/sample-database";
import { ArrowDownIcon } from "lucide-react";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { Text, TwoTone } from "#/components/site/text.tsx";
import { AtRequestTime } from "#/lib/at-request-time.tsx";

import { Grid } from "./grid.tsx";
import { MockCard } from "./mock-card.tsx";
import { Wrapper } from "./wrapper.tsx";

const CONNECT_DETAIL = "Your Postgres over verified TLS, every table at once.";

const STEPS = [
  {
    detail: (
      <AtRequestTime fallback={CONNECT_DETAIL}>
        {() =>
          sampleAvailable()
            ? "Your Postgres over verified TLS, or the sample database to start."
            : CONNECT_DETAIL
        }
      </AtRequestTime>
    ),
    title: "Connect",
  },
  {
    detail: "Describe a dashboard and the copilot builds it from your tables, or write the SQL.",
    title: "Ask",
  },
  {
    detail: "Filter it, compare with the period before, and right-click a number for its SQL.",
    title: "Check",
  },
  {
    detail: "Edit the records behind it with Undo, share it, or point your own agent at /mcp.",
    title: "Act",
  },
];

const SURFACES = ["Dashboards", "Copilot", "MCP", "/api/v1"];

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
            <TwoTone lead="How it works." rest="Connect, ask, check, act." />
          </Text>
          <Text variant="textSM" className="text-muted-foreground mt-6 text-pretty">
            Connect your Postgres and every table is browsable at once
            <AtRequestTime>
              {() => (sampleAvailable() ? ", or try it on a sample sales database" : "")}
            </AtRequestTime>
            . Dataembed keeps your dashboards, views and an activity log, never a copy of your rows,
            and never changes your schema.
          </Text>
        </div>
        <div className="col-span-12 lg:col-span-9">
          <figure>
            <figcaption className="sr-only">
              Dashboards, the copilot, MCP clients and the REST API all call one record service,
              which reads and writes your Postgres and runs plugins.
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
