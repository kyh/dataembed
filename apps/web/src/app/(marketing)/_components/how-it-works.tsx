import { ArrowDownIcon, ArrowRightIcon } from "lucide-react";

import { Cross } from "./cross";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

const STEPS = [
  {
    detail: "A managed Postgres to start, or yours through a read-only role.",
    title: "Connect",
  },
  {
    detail: "Objects, fields and saved views on top of your tables.",
    title: "Shape",
  },
  {
    detail: "AI columns and web search fill the gaps, citing what they read.",
    title: "Enrich",
  },
  {
    detail: "Work in the grid, ask the copilot, or point your own agent at /api/mcp.",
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
  <section>
    <Wrapper
      id="how-it-works"
      variant="standard"
      className="border-base-800 relative scroll-mt-24 border-t pt-24 pb-16 lg:pt-32"
    >
      <Cross className="-top-[0.6rem] -right-[0.65rem]" />
      <Cross className="-top-[0.6rem] -left-[0.65rem]" />
      <div className="max-w-2xl text-balance">
        <Text tag="h2" variant="displayMD" className="font-display text-white">
          How it works
        </Text>
        <Text tag="p" variant="textBase" className="text-base-500 mt-4">
          Start in minutes on a managed workspace with People, Companies and Deals. Move to your own
          database whenever you&apos;re ready — the objects and views come with you.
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
          The grid, the copilot, MCP clients and the REST API all call one record service, which
          reads and writes your Postgres and runs plugins.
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
    </Wrapper>
  </section>
);
