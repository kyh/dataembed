import { MarketingSection } from "./marketing-section";
import { Text } from "./text";

interface Feature {
  bgClass: string;
  description: string;
  title: string;
}

const FEATURES: Feature[] = [
  {
    bgClass: "bg-accent-horizontal-stripes",
    description:
      "Connect a Postgres over verified TLS and every table opens as an object, read-write by default. Values stay real columns: edit cells inline, follow foreign keys in a side panel, import CSV after a dry run, export CSV or JSON.",
    title: "Every table, on connect",
  },
  {
    bgClass: "bg-base-horizontal-stripes",
    description:
      "A read-only SQL console, typed aggregates (count, sum, group by) and charts built on them. Schema changes are typed operations, like adding a column or creating a table, that show their SQL before they run.",
    title: "Query it, chart it, change it",
  },
  {
    bgClass: "bg-meshPurple",
    description:
      "The side-panel copilot, AI fill over a column, imports found on the web and plugin building all run on one agent, on the model your workspace picks, with web search, web fetch and a sandbox for code.",
    title: "One agent for every AI job",
  },
  {
    bgClass: "bg-light-horizontal-stripes",
    description:
      "Record edits and view, layout and plugin changes run at once and show Undo, whoever makes them. When an agent asks for what can't be undone, like a delete or a schema change, it waits for a person's approval.",
    title: "Undo first",
  },
  {
    bgClass: "bg-meshLightBlue",
    description:
      "Every view and page layout has an Everyone layer and a Just-me layer. Your tweaks save to Just me and Save for everyone promotes them. Ask the agent for a change and it lands in Just me, live.",
    title: "Everyone, or just me",
  },
  {
    bgClass: "bg-accent-vertical-stripes",
    description:
      "The core ships as plugins on the same API. Plugins built inside Dataembed are a UI spec rendered with the app's own components, with a sandboxed frame as the escape hatch, and no server code.",
    title: "Plugins all the way down",
  },
];

export const Features = () => (
  <MarketingSection
    id="features"
    bleed={
      <ul className="relative grid grid-cols-1 gap-px md:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((feature) => (
          <li key={feature.title} className="flex h-full flex-col justify-between overflow-hidden">
            <div className="bg-base-900 flex h-full flex-col p-4 pt-24">
              <Text tag="h3" variant="textBase" className="text-white">
                {feature.title}
              </Text>
              <Text tag="p" variant="textSM" className="text-base-400">
                {feature.description}
              </Text>
            </div>
            <div className={`-mx-px aspect-12/8 p-4 ${feature.bgClass}`} />
          </li>
        ))}
      </ul>
    }
  >
    <div className="relative max-w-2xl text-balance">
      <Text tag="h2" variant="displayMD" className="font-display text-white">
        A database client, an agent and a view layer
      </Text>
      <Text tag="p" variant="textBase" className="text-base-400 mt-4">
        Three layers on one API. Whatever a person can do in Dataembed, an agent can do too, and
        both land in the same activity log.
      </Text>
    </div>
  </MarketingSection>
);
