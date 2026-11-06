"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRightIcon,
  BotIcon,
  CheckIcon,
  DatabaseIcon,
  PlugIcon,
  SparklesIcon,
  TableIcon,
  UsersIcon,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { cn } from "cn";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { objectHref, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { setCopilotOpen } from "@/components/copilot/copilot-store";
import { orpc } from "@/orpc/client";

const CARD_CLASS =
  "group flex flex-col gap-2 rounded-lg border bg-card p-4 text-left text-card-foreground";
const INTERACTIVE_CLASS =
  "outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring/50";

interface CardContentProps {
  description: string;
  icon: ReactNode;
  /** Top-right corner: "Done", an arrow for a card that leads somewhere, or nothing for a note. */
  status: "done" | "go" | "none";
  title: string;
}

const CardContent = ({ description, icon, status, title }: CardContentProps) => (
  <>
    <div className="flex w-full items-center justify-between">
      <span className="flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4">
        {icon}
      </span>
      {status === "done" ? (
        <span className="flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
          <CheckIcon className="size-3.5" />
          Done
        </span>
      ) : null}
      {status === "go" ? (
        <ArrowRightIcon className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      ) : null}
    </div>
    <div>
      <p className="text-sm font-medium">{title}</p>
      <p className="mt-1 text-xs text-muted-foreground">{description}</p>
    </div>
  </>
);

interface StepProps {
  description: string;
  icon: ReactNode;
  title: string;
}

/** A step that opens a page. */
const LinkStep = ({
  done = false,
  href,
  ...content
}: StepProps & { done?: boolean; href: string }) => (
  <Link href={href} className={cn(CARD_CLASS, INTERACTIVE_CLASS)}>
    <CardContent {...content} status={done ? "done" : "go"} />
  </Link>
);

/** A step that does something on this page. */
const ButtonStep = ({
  disabled,
  onClick,
  ...content
}: StepProps & { disabled: boolean; onClick: () => void }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className={cn(CARD_CLASS, INTERACTIVE_CLASS)}
  >
    <CardContent {...content} status="go" />
  </button>
);

/** Something to know rather than a step to take. */
const NoteStep = (content: StepProps) => (
  <div className={cn(CARD_CLASS, "bg-muted/30")}>
    <CardContent {...content} status="none" />
  </div>
);

/**
 * Whether AI can run: an optional probe, not prefetched, so undefined while unknown (loading, or
 * the probe failed). Other panels (the copilot) may have it cached before this page hydrates, so
 * it counts only after hydration, or the hydrating render would differ from the server's.
 */
const useAiReady = (): boolean | undefined => {
  const hydrated = useIsHydrated();
  const settings = useQuery({ ...orpc.ai.getSettings.queryOptions({ input: {} }), retry: false });
  return hydrated ? settings.data?.settings.ready : undefined;
};

/** The same kind of probe for "is any plugin on" (built-in ones always are); false until known. */
const usePluginsOn = (): boolean => {
  const hydrated = useIsHydrated();
  const plugins = useQuery({ ...orpc.plugins.list.queryOptions({ input: {} }), retry: false });
  return (
    hydrated &&
    (plugins.data?.plugins ?? []).some(
      (plugin) => plugin.tier !== "core" && plugin.state !== "disabled",
    )
  );
};

const GRID_CLASS = "grid grid-cols-1 gap-2 sm:grid-cols-2";

/** An admin's setup steps: what to connect and turn on, and who to bring in. */
const AdminSteps = ({ dataSourceCount }: { dataSourceCount: number }) => {
  const workspace = useWorkspaceSlug();
  const aiReady = useAiReady();
  const pluginsOn = usePluginsOn();
  return (
    <div className={cn(GRID_CLASS, "lg:grid-cols-3")}>
      <LinkStep
        href={settingsHref(workspace, "data-sources")}
        icon={<DatabaseIcon />}
        title="Connect your database"
        description="Work on records that live in your own Postgres, read-only by default."
        done={dataSourceCount > 1}
      />
      <LinkStep
        href={settingsHref(workspace, "plugins")}
        icon={<PlugIcon />}
        title="Turn on plugins"
        description="Find records on the web, enrich them with AI, and more."
        done={pluginsOn}
      />
      <LinkStep
        href={settingsHref(workspace, "ai")}
        icon={<SparklesIcon />}
        title="Set up AI"
        description="Use the AI Gateway or bring your own Anthropic or OpenAI key."
        done={aiReady === true}
      />
      <LinkStep
        href={settingsHref(workspace, "ai")}
        icon={<BotIcon />}
        title="Connect your agent (MCP)"
        description="Let Claude Code, Cursor or your own agent work on the CRM."
      />
      {/* Never marked done: the member count isn't in the workspace summary. */}
      <LinkStep
        href={settingsHref(workspace, "members")}
        icon={<UsersIcon />}
        title="Invite your team"
        description="Add teammates to this workspace and choose what they can do."
      />
    </div>
  );
};

/** A member's first steps: only what a member can do, so nothing that needs an admin's rights. */
const MemberSteps = ({ firstObject }: { firstObject: CrmObject | undefined }) => {
  const workspace = useWorkspaceSlug();
  const aiReady = useAiReady();
  const hydrated = useIsHydrated();
  return (
    <div className={cn(GRID_CLASS, "lg:grid-cols-4")}>
      {firstObject === undefined ? null : (
        <LinkStep
          href={objectHref(workspace, firstObject.slug)}
          icon={<TableIcon />}
          title="Explore your records"
          description={`Filter, sort and open records, starting with ${firstObject.labelPlural}.`}
        />
      )}
      {/* While unknown, offer the copilot: it says itself when AI isn't set up. */}
      {aiReady === false ? (
        <NoteStep
          icon={<SparklesIcon />}
          title="AI isn't set up yet"
          description="Ask a workspace admin to set up AI. Then the copilot can work on your records with you."
        />
      ) : (
        <ButtonStep
          // Server-rendered before its click handler exists: inert until the page hydrates,
          // so a click is never lost.
          disabled={!hydrated}
          onClick={() => setCopilotOpen(true)}
          icon={<SparklesIcon />}
          title="Ask the copilot"
          description="Find, summarize and update records by asking in plain words."
        />
      )}
      <LinkStep
        href="/docs/agents"
        icon={<BotIcon />}
        title="Use your own agent"
        description="Claude Code, Cursor or your own agent can work on the CRM over MCP, with a key from an admin."
      />
      <LinkStep
        href={settingsHref(workspace, "members")}
        icon={<UsersIcon />}
        title="See who's here"
        description="The people in this workspace and their roles."
      />
    </div>
  );
};

/**
 * The home page's "Get started" steps, for the viewer's role: those who may set the workspace up
 * (connect a database, the first step) get the setup steps, the others get going in it. The role
 * comes from `workspace.get`, which the home page settles on the server, so both renders agree.
 */
export const GetStarted = ({
  dataSourceCount,
  objects,
}: {
  dataSourceCount: number;
  objects: readonly CrmObject[];
}) =>
  useMayCall(["dataSources", "create"]) ? (
    <AdminSteps dataSourceCount={dataSourceCount} />
  ) : (
    <MemberSteps firstObject={objects[0]} />
  );
