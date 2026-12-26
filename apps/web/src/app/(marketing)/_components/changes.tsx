import { cn } from "cn";
import type { ReactNode } from "react";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { Text, TwoTone } from "#/components/site/text.tsx";

import changeThis from "../_assets/change-this.webp";
import editUndo from "../_assets/edit-undo.webp";
import { AppShot } from "./app-shot.tsx";
import { Grid } from "./grid.tsx";
import { MockCard } from "./mock-card.tsx";
import { Wrapper } from "./wrapper.tsx";

const VIEW_SETTINGS = [
  { label: "Hazard", value: "Undeclared allergen" },
  { label: "Period", value: "Last 90 days" },
  { label: "Compare", value: "On" },
];

const LayerStill = () => (
  <MockCard>
    <span className="text-muted-foreground text-sm">Recall review</span>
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

const SHOT_SIZES = "(min-width: 64rem) 40vw, (min-width: 48rem) 60vw, 120vw";

interface Card {
  title: string;
  description: string;
  still: ReactNode;
  stillClassName?: string;
}

const CARDS: Card[] = [
  {
    description:
      "Spot a project in the wrong stage? Change it in the table or on its record, or ask the copilot to. Every edit, yours or an agent's, shows Undo. A delete an agent asks for waits for a person's approval.",
    still: (
      <AppShot
        src={editUndo}
        alt="A project's stage changed in the projects table, with a Project updated toast and its Undo button"
        sizes={SHOT_SIZES}
        className="relative h-auto w-full"
      />
    ),
    title: "Fix what you find, with Undo",
  },
  {
    description:
      "Right-click any number, chart or table and choose Change this. The copilot rebuilds that part and leaves the rest of the page alone, so your app gets better one ask at a time.",
    still: (
      <AppShot
        src={changeThis}
        alt="Right-clicking a number opens Change this number, Change this page and Where's this from"
        sizes={SHOT_SIZES}
        className="relative h-auto w-[150%] max-w-none rounded-r-none"
      />
    ),
    stillClassName: "justify-start pr-0",
    title: "Change one part",
  },
  {
    description:
      "An app that fits you doesn't have to suit anyone else. Your changes save to Just me, on top of what everyone sees, until an owner or admin saves them for everyone. The records underneath are the same for all of you.",
    still: <LayerStill />,
    title: "Yours alone, or everyone's",
  },
];

/** What makes it malleable: fix the record, change one part, keep or share the shape. */
export const Changes = () => (
  <section>
    <Wrapper className="py-24">
      <Grid className="items-end gap-y-6">
        <Text
          tag="h2"
          variant="displaySM"
          className="col-span-12 font-medium tracking-tight text-balance lg:col-span-6"
        >
          <TwoTone
            lead="Then make it do more."
            rest="Act on the records, and change the app itself."
          />
        </Text>
        <Text className="text-muted-foreground col-span-12 text-pretty lg:col-span-4 lg:col-start-9">
          Fix a record where you spot it, and reshape the page around it. Every change lands in one
          activity log under whoever made it: you, a teammate, the copilot or your own agent.
        </Text>
      </Grid>
      <Grid tag="ul" className="mt-12 gap-y-12">
        {CARDS.map((card, index) => (
          <li key={card.title} className="col-span-12 md:col-span-6 lg:col-span-4">
            <ShaderPanel seed={index + 8} className={cn("h-96", card.stillClassName)}>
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
