/**
 * The home page's "Get started" steps, by what the viewer may do: those who may set the workspace
 * up (connect a database, the first step) get the setup steps, the others the ways around it.
 * There is no copilot step: the page header's side-panel toggle is the copilot's way in.
 */
import type { ContractPath } from "@repo/contract";
import type { IconName } from "@repo/contract/icon";
import { objectHref, settingsHref } from "@repo/contract/workspace/workspace-paths";

/** Who gets the setup steps: those who may call this (connect a database, the first step). */
export const SETUP_PROCEDURE = ["dataSources", "create"] as const satisfies ContractPath;

export interface Step {
  description: string;
  /** What it asks for is there; never set for a step nothing tells is done. */
  done: boolean;
  href: string;
  icon: IconName;
  title: string;
}

/** What the setup steps read to say they're done; undefined while it isn't known. */
export interface SetupFacts {
  aiReady: boolean | undefined;
  dataSourceCount: number;
  /** A plugin that isn't built in is on. */
  pluginsOn: boolean;
}

/** An admin's setup steps: what to connect and turn on, and who to bring in. */
export const setupSteps = (slug: string, facts: SetupFacts): Step[] => [
  {
    description: "Work on records that live in your own Postgres, read-only by default.",
    // The workspace database is the first.
    done: facts.dataSourceCount > 1,
    href: settingsHref(slug, "data-sources"),
    icon: "database",
    title: "Connect your database",
  },
  {
    description: "Add features to this workspace.",
    done: facts.pluginsOn,
    href: settingsHref(slug, "plugins"),
    icon: "plug",
    title: "Turn on plugins",
  },
  {
    description: "Use the AI Gateway or bring your own Anthropic or OpenAI key.",
    done: facts.aiReady === true,
    href: settingsHref(slug, "ai"),
    icon: "sparkles",
    title: "Set up AI",
  },
  {
    description: "Let Claude Code, Cursor or your own agent work on the CRM.",
    done: false,
    href: settingsHref(slug, "ai"),
    icon: "bot",
    title: "Connect your agent (MCP)",
  },
  {
    description: "Add teammates to this workspace and choose what they can do.",
    // Never done: the member count isn't in the workspace summary.
    done: false,
    href: settingsHref(slug, "members"),
    icon: "users",
    title: "Invite your team",
  },
];

/** A member's first steps: only what a member can do, starting with the first object's records. */
export const memberSteps = (
  slug: string,
  firstObject?: { labelPlural: string; slug: string },
): Step[] => [
  ...(firstObject === undefined
    ? []
    : [
        {
          description: `Filter, sort and open records, starting with ${firstObject.labelPlural}.`,
          done: false,
          href: objectHref(slug, firstObject.slug),
          icon: "table" as const,
          title: "Explore your records",
        },
      ]),
  {
    description:
      "Claude Code, Cursor or your own agent can work on the CRM over MCP: add its URL and sign in.",
    done: false,
    href: settingsHref(slug, "ai"),
    icon: "bot",
    title: "Use your own agent",
  },
  {
    description: "The people in this workspace and their roles.",
    done: false,
    href: settingsHref(slug, "members"),
    icon: "users",
    title: "See who's here",
  },
];
