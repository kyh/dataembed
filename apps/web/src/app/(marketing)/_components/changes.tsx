import { cn } from "cn";
import type { ReactNode } from "react";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { Text, TwoTone } from "#/components/site/text.tsx";

import { Grid } from "./grid.tsx";
import { MockCard, MockChip } from "./mock-card.tsx";
import { Wrapper } from "./wrapper.tsx";

const ACTIVITY = [
  { action: "Edited Globex", status: "Undo", who: "You" },
  { action: "Updated 3 deals", status: "Undo", who: "Copilot" },
  { action: "Delete 2 people", status: "Pending", who: "Claude Code" },
];

const ActivityStill = () => (
  <MockCard>
    <span className="text-foreground text-sm font-medium">Activity</span>
    <ul className="mt-5 flex flex-col gap-1">
      {ACTIVITY.map((entry) => (
        <li
          key={entry.action}
          className="bg-muted flex items-center justify-between gap-3 rounded-lg p-3"
        >
          <span className="flex flex-col">
            <span className="text-foreground text-sm">{entry.action}</span>
            <span className="text-muted-foreground text-xs">{entry.who}</span>
          </span>
          <MockChip className="bg-background">{entry.status}</MockChip>
        </li>
      ))}
    </ul>
  </MockCard>
);

const VIEW_SETTINGS = [
  { label: "Group by", value: "Stage" },
  { label: "Sort", value: "Close date" },
  { label: "Hidden fields", value: "2" },
];

const LayerStill = () => (
  <MockCard>
    <span className="text-muted-foreground text-sm">Deals · Pipeline</span>
    <span className="bg-muted mt-5 grid grid-cols-2 rounded-lg p-1 text-center text-xs">
      <span className="text-muted-foreground py-1.5">Everyone</span>
      <span className="bg-card text-foreground rounded-md py-1.5">Just me</span>
    </span>
    <ul className="mt-5 flex flex-col gap-2 text-xs">
      {VIEW_SETTINGS.map((setting) => (
        <li key={setting.label} className="flex items-center justify-between gap-4">
          <span className="text-muted-foreground">{setting.label}</span>
          <span className="text-foreground">{setting.value}</span>
        </li>
      ))}
    </ul>
    <span className="bg-foreground text-background mt-5 flex h-8 items-center justify-center rounded-md text-xs">
      Save for everyone
    </span>
  </MockCard>
);

const PLUGINS = [
  { name: "Board views", on: true },
  { name: "AI fields", on: true },
  { name: "Web search", on: true },
  { name: "Deal scorecard", on: false },
];

const PluginStill = () => (
  <MockCard>
    <span className="text-muted-foreground text-sm">Plugins</span>
    <ul className="mt-5 flex flex-col gap-3 text-sm">
      {PLUGINS.map((plugin) => (
        <li key={plugin.name} className="flex items-center justify-between gap-4">
          <span className="text-foreground">{plugin.name}</span>
          <span
            className={cn(
              "flex h-5 w-8 rounded-full p-0.5",
              plugin.on ? "bg-foreground justify-end" : "bg-border justify-start",
            )}
          >
            <span className="bg-background size-4 rounded-full" />
          </span>
        </li>
      ))}
    </ul>
  </MockCard>
);

interface Card {
  title: string;
  description: string;
  still: ReactNode;
}

const CARDS: Card[] = [
  {
    description:
      "Record edits and view, layout and plugin changes run at once and show Undo, whoever makes them. When an agent asks for what can't be undone, like a delete or a schema change, it waits for a person's approval.",
    still: <ActivityStill />,
    title: "Undo first",
  },
  {
    description:
      "Every view and page layout has an Everyone layer and a Just-me layer. Your tweaks save to Just me and Save for everyone promotes them. Ask the agent for a change and it lands in Just me, live.",
    still: <LayerStill />,
    title: "Everyone, or just me",
  },
  {
    description:
      "The core ships as plugins on the same API. Plugins built inside Dataembed are a UI spec rendered with the app's own components, with a sandboxed frame as the escape hatch, and no server code.",
    still: <PluginStill />,
    title: "Plugins all the way down",
  },
];

/** Changing the CRM itself: undo, layers and plugins, a card each. */
export const Changes = () => (
  <section>
    <Wrapper className="py-24">
      <Grid className="items-end gap-y-6">
        <Text
          tag="h2"
          variant="displaySM"
          className="col-span-12 font-medium tracking-tight text-balance lg:col-span-6"
        >
          <TwoTone lead="Change it by asking." rest="Undo it, or keep it to yourself." />
        </Text>
        <Text className="text-muted-foreground col-span-12 text-pretty lg:col-span-4 lg:col-start-9">
          Ask the agent or click it yourself: changes land at once, for you or for everyone, in one
          activity log under whoever made them.
        </Text>
      </Grid>
      <Grid tag="ul" className="mt-12 gap-y-12">
        {CARDS.map((card, index) => (
          <li key={card.title} className="col-span-12 md:col-span-6 lg:col-span-4">
            <ShaderPanel seed={index + 8} className="h-96">
              {card.still}
            </ShaderPanel>
            <Text tag="h3" className="text-foreground mt-6">
              {card.title}
            </Text>
            <Text variant="textSM" className="text-muted-foreground mt-2 max-w-sm text-pretty">
              {card.description}
            </Text>
          </li>
        ))}
      </Grid>
    </Wrapper>
  </section>
);
