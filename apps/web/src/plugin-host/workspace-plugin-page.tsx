"use client";

import type { SpecParams } from "@repo/contract/plugin/ui-spec";
import type { StoredPage } from "@repo/contract/plugin/workspace-plugin-schema";
import { pageIndexOf } from "@repo/contract/plugin/workspace-plugin-schema";
import { Icon } from "@repo/ui/components/icon";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { z } from "zod";

import { backHome, ErrorState } from "#/components/app/error-state.tsx";
import { useSetPageContext } from "#/components/app/page-context.tsx";
import { PageHeader } from "#/components/app/page-header.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import { FramePanel } from "./frame/frame-panel.tsx";
import type { SpecSource } from "./ui-spec/use-spec-data.ts";
import { SpecSection } from "./workspace-plugin-panel.tsx";

const BODY_CLASS = "mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 md:px-8 md:py-8";
const SPLIT_BODY_CLASS = "w-full px-4 py-6 md:px-8 md:py-8";

const rootSchema = z.object({ root: z.object({ type: z.string() }) });

const isSplit = ({ body }: StoredPage) =>
  body.kind === "spec" && rootSchema.safeParse(body.spec).data?.root.type === "split";

export const WorkspacePluginPageSkeleton = () => (
  <>
    <PageHeader title={<Skeleton className="h-4 w-32" />} />
    <div className={BODY_CLASS}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
      <Skeleton className="h-64" />
    </div>
  </>
);

const declaredParamsOf = (page: StoredPage, search: URLSearchParams) =>
  Object.fromEntries(
    Object.keys(page.params).flatMap((name) => {
      const value = search.get(name);

      return value === null || value === "" ? [] : [[name, value]];
    }),
  ) satisfies SpecParams;

const PageBody = ({
  page,
  params,
  source,
}: {
  page: StoredPage;
  params: SpecParams;
  source: SpecSource;
}) => {
  const lacking = Object.entries(page.params).filter(
    ([name, param]) => param.optional !== true && !Object.hasOwn(params, name),
  );

  if (lacking.length > 0) {
    return (
      <p className="text-sm text-muted-foreground">
        This page shows one at a time ({lacking.map(([, param]) => param.description).join(", ")}):
        open it from a link to it.
      </p>
    );
  }

  return page.body.kind === "frame" ? (
    <FramePanel body={page.body} context={null} title={page.title} />
  ) : (
    <SpecSection context={null} params={params} source={source} spec={page.body.spec} />
  );
};

/**
 * A workspace plugin's page: its spec over the whole page, reading the params its URL gives. A
 * page the plugin no longer has says so.
 */
export const WorkspacePluginPage = ({ pageId, pluginId }: { pageId: string; pluginId: string }) => {
  const workspace = useWorkspaceSlug();
  const search = useSearchParams();

  const { plugin } = useSuspenseQuery(
    orpc.plugins.get.queryOptions({ input: { pluginId, workspace } }),
  ).data;

  const page =
    plugin.origin === "workspace"
      ? plugin.pages.find((candidate) => candidate.id === pageId)
      : undefined;

  const params = page === undefined ? {} : declaredParamsOf(page, search);

  useSetPageContext({
    page: "plugin",
    pageId,
    params,
    pluginId,
    title: page?.title ?? plugin.name,
  });

  if (page === undefined || plugin.origin !== "workspace") {
    return (
      <ErrorState
        title="No such page"
        message={`${plugin.name} has no page ${pageId}: it may have been removed.`}
        back={backHome(workspace)}
        withHeader
      />
    );
  }

  const source = {
    pages: pageIndexOf(plugin.pages),
    part: { id: page.id, kind: "page", title: page.title },
    pluginId: plugin.id,
    pluginName: plugin.name,
  } satisfies SpecSource;

  return (
    <>
      <PageHeader
        title={page.title}
        icon={<Icon name={page.icon} />}
        tab={{ icon: page.icon, title: page.title }}
      />
      <div className={isSplit(page) ? SPLIT_BODY_CLASS : BODY_CLASS}>
        {page.description === undefined || isSplit(page) ? null : (
          <p className="text-sm text-muted-foreground">{page.description}</p>
        )}
        <PageBody key={JSON.stringify(params)} page={page} params={params} source={source} />
      </div>
    </>
  );
};
