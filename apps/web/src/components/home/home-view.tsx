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
} from "lucide-react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Skeleton } from "@repo/ui/components/skeleton";
import { cn } from "cn";

import type { CrmObject } from "@repo/contract/object/object-schema";
import type { RecordEventKind } from "@repo/contract/record/record-schema";
import { AppIcon } from "@/components/app/app-icon";
import { PageHeader } from "@/components/app/page-header";
import { TimeAgo } from "@/components/app/time-ago";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatCount } from "@/lib/format";
import { orpc } from "@/orpc/react";

const EVENT_VERBS: Record<RecordEventKind, string> = {
  comment: "commented on",
  created: "created",
  deleted: "deleted",
  enriched: "enriched",
  updated: "updated",
};

interface OnboardingCardProps {
  description: string;
  done?: boolean;
  href: string;
  icon: ReactNode;
  title: string;
}

const OnboardingCard = ({ description, done = false, href, icon, title }: OnboardingCardProps) => (
  <Link
    href={href}
    className="group flex flex-col gap-2 rounded-lg border bg-card p-4 text-card-foreground outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring/50"
  >
    <div className="flex items-center justify-between">
      <span className="flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4">
        {icon}
      </span>
      {done ? (
        <span className="flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
          <CheckIcon className="size-3.5" />
          Done
        </span>
      ) : (
        <ArrowRightIcon className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      )}
    </div>
    <div>
      <p className="text-sm font-medium">{title}</p>
      <p className="mt-1 text-xs text-muted-foreground">{description}</p>
    </div>
  </Link>
);

const Section = ({ children, title }: { children: ReactNode; title: string }) => (
  <section className="flex flex-col gap-3">
    <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
    {children}
  </section>
);

const objectSubtitle = (object: CrmObject): string => {
  if (object.approxRows !== null) {
    return `~${formatCount(object.approxRows)} records`;
  }
  return object.origin === "managed" ? "Workspace database" : "Connected database";
};

/**
 * Optional status probes, not prefetched: an error means "unknown". Other panels (the copilot)
 * may have them cached before this page hydrates, so they count only after hydration, or the
 * hydrating render would differ from the server's.
 */
const useAiReady = () => {
  const hydrated = useHydrated();
  const settings = useQuery({ ...orpc.ai.getSettings.queryOptions(), retry: false });
  return hydrated && (settings.data?.settings.ready ?? false);
};

const usePluginsOn = () => {
  const hydrated = useHydrated();
  const plugins = useQuery({ ...orpc.plugins.list.queryOptions(), retry: false });
  return hydrated && (plugins.data?.plugins ?? []).some((plugin) => plugin.enabled);
};

export const HomeViewSkeleton = () => (
  <>
    <PageHeader title="Home" />
    <div className={cn("mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-6 md:px-8 md:py-8")}>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-64" />
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
    </div>
  </>
);

/**
 * The workspace home: objects at a glance, getting-started steps and recent record activity.
 * The page prefetches the summary and objects; its Suspense fallback is the skeleton.
 */
export const HomeView = () => {
  const summary = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions());
  const aiReady = useAiReady();
  const pluginsOn = usePluginsOn();

  const objectsById = new Map(objects.data.objects.map((object) => [object.id, object]));
  const { activity, dataSourceCount, workspace } = summary.data;

  return (
    <>
      <PageHeader title="Home" />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-6 md:px-8 md:py-8">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{workspace.name}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {formatCount(summary.data.objectCount)} objects across {formatCount(dataSourceCount)}{" "}
            {dataSourceCount === 1 ? "data source" : "data sources"}
          </p>
        </div>

        <Section title="Objects">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {objects.data.objects.map((object) => (
              <Link
                key={object.id}
                href={`/objects/${object.slug}`}
                className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5 outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <span className="flex size-8 items-center justify-center rounded-md bg-muted">
                  <AppIcon name={object.icon} className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{object.labelPlural}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {objectSubtitle(object)}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </Section>

        <Section title="Get started">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <OnboardingCard
              href="/settings/data-sources"
              icon={<DatabaseIcon />}
              title="Connect your database"
              description="Work on records that live in your own Postgres, read-only by default."
              done={dataSourceCount > 1}
            />
            <OnboardingCard
              href="/settings/plugins"
              icon={<PlugIcon />}
              title="Turn on plugins"
              description="Find records on the web, enrich them with AI, and more."
              done={pluginsOn}
            />
            <OnboardingCard
              href="/settings/ai"
              icon={<SparklesIcon />}
              title="Set up AI"
              description="Use the AI Gateway or bring your own Anthropic or OpenAI key."
              done={aiReady}
            />
            <OnboardingCard
              href="/settings/ai"
              icon={<BotIcon />}
              title="Connect your agent (MCP)"
              description="Let Claude Code, Cursor or your own agent work on the CRM."
            />
          </div>
        </Section>

        <Section title="Recent activity">
          {activity.length === 0 ? (
            <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
              Edits, new records and notes show up here.
            </p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {activity.map((event) => {
                const object = objectsById.get(event.objectId);
                const canOpen =
                  object !== undefined && object.primaryKey !== null && event.kind !== "deleted";
                const label = (
                  <>
                    <span className="font-medium">{event.actorName}</span>{" "}
                    <span className="text-muted-foreground">{EVENT_VERBS[event.kind]}</span>{" "}
                    <span className="font-medium">a {event.objectLabel.toLowerCase()}</span>
                  </>
                );
                return (
                  <li
                    key={`${event.createdAt}-${event.recordId}-${event.kind}`}
                    className="flex items-center gap-3 px-3 py-2 text-sm"
                  >
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted">
                      <AppIcon name={object?.icon} className="size-3.5" />
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {canOpen ? (
                        <Link
                          href={`/objects/${object.slug}/${encodeURIComponent(event.recordId)}`}
                          className="outline-none hover:underline focus-visible:underline"
                        >
                          {label}
                        </Link>
                      ) : (
                        label
                      )}
                    </span>
                    <TimeAgo
                      value={event.createdAt}
                      className="shrink-0 text-xs text-muted-foreground"
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
};
