"use client";

import { PLACES } from "@repo/contract/plugin/places";
import type { UiNodeType } from "@repo/contract/plugin/ui-spec";
import type { UiSpecExample } from "@repo/contract/plugin/ui-spec-examples";
import {
  UI_NODE_TYPES,
  UI_SPEC_EXAMPLES,
  uiNodeDescriptionOf,
} from "@repo/contract/plugin/ui-spec-examples";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { readStateOf, unreadable } from "@repo/plugin-sdk/read-state";
import { Badge } from "@repo/ui/components/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible";
import { Skeleton } from "@repo/ui/components/skeleton";
import { skipToken, useQuery } from "@tanstack/react-query";
import { ChevronRightIcon } from "lucide-react";

import { ReadFallback } from "@/components/app/read-fallback";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { SettingsBackLink, SettingsPage } from "@/components/settings/settings-page";
import { orpc } from "@/orpc/client";
import { ContributionBoundary } from "@/plugin-host/contribution-boundary";
import { SpecPanel } from "@/plugin-host/ui-spec/spec-panel";

const useExampleContext = (example: UiSpecExample) => {
  const workspace = useWorkspaceSlug();
  const object = "object" in example ? example.object : null;

  const first = readStateOf(
    useQuery(
      orpc.records.list.queryOptions({
        input: object === null ? skipToken : { limit: 1, object, workspace },
      }),
    ),
  );

  if (object === null) {
    return { data: null, kind: "ready" } as const;
  }

  if (first.kind !== "ready") {
    return first;
  }

  const [record] = first.data.records;

  return record === undefined
    ? unreadable(`It shows on a record's page: add a record to ${object} to see it`)
    : ({ data: { object, recordId: record.id }, kind: "ready" } as const);
};

const ExamplePreview = ({ example, title }: { example: UiSpecExample; title: string }) => {
  const context = useExampleContext(example);

  return context.kind === "ready" ? (
    <ContributionBoundary id={`components/${title}`} title={title}>
      <SpecPanel context={context.data} spec={example.spec} />
    </ContributionBoundary>
  ) : (
    <ReadFallback read={context} loading={<Skeleton className="h-16 w-full" />} />
  );
};

const ComponentCard = ({ type }: { type: UiNodeType }) => {
  const example: UiSpecExample = UI_SPEC_EXAMPLES[type];

  return (
    <li id={type} className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-mono text-sm font-medium">{type}</h3>
          <Badge variant="secondary">{PLACES[example.place].title}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">{uiNodeDescriptionOf(type)}</p>
      </div>
      <div className="rounded-lg bg-background p-3">
        <ExamplePreview example={example} title={type} />
      </div>
      <Collapsible>
        <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ChevronRightIcon className="size-3.5 transition-transform group-data-panel-open:rotate-90" />
          Spec
        </CollapsibleTrigger>
        <CollapsibleContent>
          <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs">
            {JSON.stringify(example.spec, null, 2)}
          </pre>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
};

/**
 * The spec catalog, each node drawn live from the example agents read with the manifest's schema,
 * over this workspace's own records.
 */
export const ComponentGallery = () => {
  const workspace = useWorkspaceSlug();

  return (
    <SettingsPage
      title={
        <span className="flex items-center gap-2">
          <SettingsBackLink href={settingsHref(workspace, "plugins")} label="All plugins" />
          Components
        </span>
      }
      description="What the copilot and agents build sections from. Each is drawn from the example they're given, over the sample's companies, people and deals."
    >
      <ul aria-label="Components" className="grid gap-3 md:grid-cols-2">
        {UI_NODE_TYPES.map((type) => (
          <ComponentCard key={type} type={type} />
        ))}
      </ul>
    </SettingsPage>
  );
};
