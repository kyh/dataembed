import { ArrowDownIcon, ArrowRightIcon } from "lucide-react";
import { sampleAvailable } from "@repo/service/sample/sample-database";

import { AtRequestTime } from "@/lib/at-request-time";

import { MarketingSection } from "./marketing-section";
import { Text } from "./text";

const STEPS = [
  {
    detail: (
      <AtRequestTime>
        {() =>
          sampleAvailable()
            ? "Your Postgres over verified TLS, or the sample database to start."
            : "Your Postgres over verified TLS, every table at once."
        }
      </AtRequestTime>
    ),
    title: "Connect",
  },
  {
    detail: "Views, layouts and plugins, for you or for everyone. Ask the agent to change them.",
    title: "Shape",
  },
  {
    detail: "AI fill and imports from the web run as jobs you can watch and cancel.",
    title: "Enrich",
  },
  {
    detail:
      "Work in the grid or the SQL console, ask the copilot, or point your agent at /api/mcp.",
    title: "Operate",
  },
];

const SURFACES = ["Grid", "Copilot", "MCP", "/api/v1"];

const Arrow = () => (
  <span aria-hidden="true" className="text-base-600 flex justify-center">
    <ArrowRightIcon className="hidden size-4 md:block" />
    <ArrowDownIcon className="size-4 md:hidden" />
  </span>
);

/** The four steps, then the architecture in one strip: every surface → one service → your DB. */
export const HowItWorks = () => (
  <MarketingSection id="how-it-works" stripes={false} className="pb-16">
    <div className="max-w-2xl text-balance">
      <Text tag="h2" variant="displayMD" className="font-display text-white">
        How it works
      </Text>
      <Text tag="p" variant="textBase" className="text-base-500 mt-4">
        Connect your Postgres and every table is browsable at once
        <AtRequestTime>
          {() => (sampleAvailable() ? ", or try it on a sample sales database" : "")}
        </AtRequestTime>
        . Dataembed keeps your views, layouts, plugins and an activity log, never a copy of your
        rows.
      </Text>
    </div>
    <ol className="mt-12 grid grid-cols-1 gap-px sm:grid-cols-2 lg:grid-cols-4">
      {STEPS.map((step, index) => (
        <li key={step.title} className="bg-base-900 flex flex-col gap-2 p-4 pb-10">
          <span className="text-base-500 font-mono text-xs">0{index + 1}</span>
          <Text tag="h3" variant="textBase" className="text-white">
            {step.title}
          </Text>
          <Text tag="p" variant="textSM" className="text-base-400">
            {step.detail}
          </Text>
        </li>
      ))}
    </ol>
    <figure className="border-base-800 mt-10 flex flex-col items-stretch gap-3 rounded-xl border p-4 font-mono text-xs md:flex-row md:items-center">
      <figcaption className="sr-only">
        The grid, the copilot, MCP clients and the REST API all call one record service, which reads
        and writes your Postgres and runs plugins.
      </figcaption>
      <div aria-hidden="true" className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4">
        {SURFACES.map((surface) => (
          <span
            key={surface}
            className="border-base-700 text-base-300 rounded-md border px-3 py-2 text-center"
          >
            {surface}
          </span>
        ))}
      </div>
      <Arrow />
      <div
        aria-hidden="true"
        className="flex flex-col gap-1 rounded-md bg-white px-4 py-2 text-center text-black"
      >
        Record service
        <span className="text-[10px] text-black/60">scopes · validation · activity log</span>
      </div>
      <Arrow />
      <div aria-hidden="true" className="flex flex-col gap-2 md:w-48">
        <span className="bg-accent-600 rounded-md px-3 py-2 text-center text-white">
          Your Postgres
        </span>
        <span className="border-base-700 text-base-300 rounded-md border border-dashed px-3 py-2 text-center">
          Plugins
        </span>
      </div>
    </figure>
  </MarketingSection>
);
