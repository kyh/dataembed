import type { LucideIcon } from "lucide-react";
import {
  BotIcon,
  BracesIcon,
  DatabaseIcon,
  LayersIcon,
  PlugIcon,
  SparklesIcon,
} from "lucide-react";

import { MarketingSection } from "./marketing-section";
import { Text } from "./text";

interface Feature {
  bgClass: string;
  description: string;
  icon: LucideIcon;
  title: string;
}

const FEATURES: Feature[] = [
  {
    bgClass: "bg-accent-horizontal-stripes",
    description:
      "Connect a database and pick tables: they become objects. Rows stay where they are — read-only by default, never copied, no DDL against your schema. Or start on a Postgres we manage.",
    icon: DatabaseIcon,
    title: "Bring your own Postgres",
  },
  {
    bgClass: "bg-base-horizontal-stripes",
    description:
      "Create objects and fields or import them from tables. Filter, sort and save views. Built-in field types register through the same registry plugins use.",
    icon: LayersIcon,
    title: "Every object, field and view is yours",
  },
  {
    bgClass: "bg-meshPurple",
    description:
      "Write a prompt once and the workspace model fills a value per record, with the sources and quotes it used. Run one cell, a selection or the whole column.",
    icon: SparklesIcon,
    title: "AI columns with evidence",
  },
  {
    bgClass: "bg-light-horizontal-stripes",
    description:
      "The built-in copilot reads and changes records, asking before every write. Or connect Claude, Cursor or your own agent over MCP: sign in from it, or give it a scoped API key.",
    icon: BotIcon,
    title: "Your agent or ours",
  },
  {
    bgClass: "bg-meshLightBlue",
    description:
      "Web search, AI attributes and copilot instructions ship as plugins on the API the core uses. Turn them on per workspace and give them their own keys.",
    icon: PlugIcon,
    title: "Features are plugins",
  },
  {
    bgClass: "bg-accent-vertical-stripes",
    description:
      "The grid, the copilot, MCP and /api/v1 all go through one record service, so scopes, validation and the activity log apply to every caller.",
    icon: BracesIcon,
    title: "One API underneath",
  },
];

export const Features = () => (
  <MarketingSection id="features" className="pb-8">
    <div className="relative mx-auto max-w-2xl text-center text-balance">
      <Text tag="h2" variant="displayMD" className="font-display text-white">
        Customizable all the way down
      </Text>
      <Text tag="p" variant="textBase" className="text-base-500 mt-4">
        Most CRMs let you rename a field. Dataembed lets you choose the database, the schema, the
        agent and the features — and keeps them on one API.
      </Text>
    </div>
    <ul className="relative mt-12 grid grid-cols-1 gap-px md:grid-cols-2 lg:grid-cols-3">
      {FEATURES.map((feature) => (
        <li key={feature.title} className="flex h-full flex-col">
          <div className={`relative aspect-12/5 ${feature.bgClass}`}>
            <span className="bg-base-950/80 absolute bottom-3 left-4 flex size-9 items-center justify-center rounded-md border border-white/10 text-white backdrop-blur">
              <feature.icon className="size-4" aria-hidden="true" />
            </span>
          </div>
          <div className="bg-base-900 h-full p-4 pb-16">
            <Text tag="h3" variant="textBase" className="text-white">
              {feature.title}
            </Text>
            <Text tag="p" variant="textSM" className="text-base-400 mt-2">
              {feature.description}
            </Text>
          </div>
        </li>
      ))}
    </ul>
  </MarketingSection>
);
