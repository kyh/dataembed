import { cn } from "cn";
import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { Text, TwoTone } from "#/components/site/text.tsx";

import { Grid } from "./grid.tsx";
import { MockCard, MockChip } from "./mock-card.tsx";
import { Wrapper } from "./wrapper.tsx";

const TABLES = [
  { name: "companies", schema: "public.companies" },
  { name: "people", schema: "public.people" },
  { name: "deals", schema: "public.deals" },
];

const ConnectStill = () => (
  <MockCard>
    <span className="flex items-center justify-between">
      <span className="text-foreground text-sm font-medium">Your Postgres</span>
      <MockChip>Verified TLS</MockChip>
    </span>
    <ul className="mt-5 flex flex-col gap-1">
      {TABLES.map((table, index) => (
        <li
          key={table.name}
          className={cn(
            "flex items-center justify-between gap-3 rounded-lg p-3",
            index === 0 && "bg-muted",
          )}
        >
          <span className="flex flex-col">
            <span className="text-foreground text-sm">{table.name}</span>
            <span className="text-muted-foreground text-xs">{table.schema}</span>
          </span>
          <span className="text-muted-foreground text-xs">Read-write</span>
        </li>
      ))}
    </ul>
  </MockCard>
);

const SchemaStill = () => (
  <MockCard>
    <span className="text-foreground text-sm font-medium">Add a column to deals</span>
    <ul className="mt-5 flex flex-col gap-2 text-xs">
      <li className="flex items-center justify-between gap-4">
        <span className="text-muted-foreground">Column</span>
        <span className="text-foreground">next_step</span>
      </li>
      <li className="flex items-center justify-between gap-4">
        <span className="text-muted-foreground">Type</span>
        <span className="text-foreground">text</span>
      </li>
    </ul>
    <code className="bg-muted text-foreground mt-5 rounded-lg p-3 font-mono text-xs leading-relaxed">
      ALTER TABLE deals ADD COLUMN next_step text;
    </code>
    <span className="bg-foreground text-background mt-2 flex h-8 items-center justify-center rounded-md text-xs">
      Run
    </span>
  </MockCard>
);

const FILL = [
  { company: "Acme Corp", done: true, value: "Strong fit" },
  { company: "Initech", done: true, value: "Weak fit" },
  { company: "Hooli", done: true, value: "Strong fit" },
  { company: "Umbrella", done: false, value: "Searching" },
];

const FillStill = () => (
  <MockCard>
    <span className="text-muted-foreground text-sm">Fill ICP fit on companies</span>
    <span className="text-foreground mt-1 text-2xl tracking-tight tabular-nums">
      {FILL.filter((row) => row.done).length} of {FILL.length}
    </span>
    <ul className="mt-6 flex flex-col gap-3">
      {FILL.map((row) => (
        <li key={row.company} className="flex items-center gap-3 text-sm">
          <span
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-full",
              row.done ? "bg-foreground text-background" : "outline-border outline",
            )}
          >
            {row.done ? <CheckIcon className="size-3" /> : null}
          </span>
          <span className="text-foreground">{row.company}</span>
          <span className="text-muted-foreground ml-auto">{row.value}</span>
        </li>
      ))}
    </ul>
  </MockCard>
);

interface Row {
  title: string;
  subtitle: string;
  description: string;
  still: ReactNode;
}

const ROWS: Row[] = [
  {
    description:
      "Connect a Postgres over verified TLS and every table opens as an object, read-write by default. Values stay real columns: edit cells inline, open linked records in a record sheet over the page, import CSV after a dry run, export CSV or JSON.",
    still: <ConnectStill />,
    subtitle: "Read-write by default",
    title: "Every table, on connect",
  },
  {
    description:
      "A read-only SQL console, typed aggregates (count, sum, group by) and charts built on them. Schema changes are typed operations, like adding a column or creating a table, that show their SQL before they run.",
    still: <SchemaStill />,
    subtitle: "SQL shown before it runs",
    title: "Query it, chart it, change it",
  },
  {
    description:
      "The beside copilot, AI fill over a column, records found on the web and plugin building all run on one agent, on the model your workspace picks, with web search, web fetch and a sandbox for code.",
    still: <FillStill />,
    subtitle: "On the model you pick",
    title: "One agent for every AI job",
  },
];

/** The three layers, a row each: what it does beside a still of it. */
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
            lead="A database client, an agent and a view layer."
            rest="Whatever a person can do, an agent can too."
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
            <ShaderPanel seed={index + 4} className="col-span-12 h-96 rounded-lg lg:col-span-7">
              {row.still}
            </ShaderPanel>
          </Grid>
        ))}
      </div>
    </Wrapper>
  </section>
);
