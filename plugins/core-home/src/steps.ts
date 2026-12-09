import type { ContractPath } from "@repo/contract";
import type { IconName } from "@repo/contract/icon";
import { objectHref, settingsHref } from "@repo/contract/workspace/workspace-paths";

/** Who gets the setup steps: those who may call this (connect a database, the first step). */
export const SETUP_PROCEDURE = ["dataSources", "connect"] as const satisfies ContractPath;

export interface Step {
  /** What its button says. */
  action: string;
  description: string;
  /** What it asks for is there; never set for a step nothing tells is done. */
  done?: boolean;
  href: string;
  icon: IconName;
  title: string;
}

/** What the setup steps read to say they're done; false while it isn't known. */
export interface SetupFacts {
  /** A database people connected (not the sample) is a source of the workspace. */
  ownDatabase: boolean;
}

export const setupSteps: (slug: string, facts: SetupFacts) => Step[] = (
  slug: string,
  facts: SetupFacts,
) => [
  {
    action: "Connect a database",
    description: "Work on records that live in your own Postgres, right where they are.",
    done: facts.ownDatabase,
    href: settingsHref(slug, "data-sources"),
    icon: "database",
    title: "Connect your database",
  },
  {
    action: "Open plugins",
    description: "Turn features on or off for this workspace.",
    href: settingsHref(slug, "plugins"),
    icon: "plug",
    title: "Choose your plugins",
  },
  {
    action: "Connect an agent",
    description: "Let Claude Code, Cursor or your own agent work on your data.",
    href: settingsHref(slug, "ai"),
    icon: "bot",
    title: "Connect your agent (MCP)",
  },
  {
    action: "Invite people",
    description: "Add teammates to this workspace and choose what they can do.",
    href: settingsHref(slug, "members"),
    icon: "users",
    title: "Invite your team",
  },
];

export const memberSteps: (
  slug: string,
  firstObject?: { labelPlural: string; slug: string },
) => Step[] = (slug: string, firstObject?: { labelPlural: string; slug: string }) => [
  ...(firstObject === undefined
    ? []
    : [
        {
          action: "Open records",
          description: `Filter, sort and open records, starting with ${firstObject.labelPlural}.`,
          href: objectHref(slug, firstObject.slug),
          icon: "table" as const,
          title: "Explore your records",
        },
      ]),
  {
    action: "Connect an agent",
    description:
      "Claude Code, Cursor or your own agent can work on your data over MCP: add its URL and sign in.",
    href: settingsHref(slug, "ai"),
    icon: "bot",
    title: "Use your own agent",
  },
  {
    action: "Open members",
    description: "The people in this workspace and their roles.",
    href: settingsHref(slug, "members"),
    icon: "users",
    title: "See who's here",
  },
];
