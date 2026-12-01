"use client";

import type { AdditivePlaceId } from "@repo/contract/plugin/places";
import type { SpecContext, SpecParams } from "@repo/contract/plugin/ui-spec";
import { pageIndexOf } from "@repo/contract/plugin/workspace-plugin-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import type { PlaceContexts } from "@repo/plugin-sdk/contributions/panels";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import { RemovedContribution, UnknownContribution } from "./contribution-boundary.tsx";
import { FramePanel } from "./frame/frame-panel.tsx";
import { salvageSpec } from "./ui-spec/salvage-spec.ts";
import { SpecPanel } from "./ui-spec/spec-panel.tsx";
import type { SpecSource } from "./ui-spec/use-spec-data.ts";

const specContextOf = (context: PlaceContexts[AdditivePlaceId]) =>
  "recordId" in context ? { object: context.object.slug, recordId: context.recordId } : null;

/** A plugin's spec, salvaged: a node this version can't draw shows so in its place. */
export const SpecSection = ({
  context,
  params,
  source,
  spec: stored,
}: {
  context: SpecContext | null;
  params?: SpecParams;
  source: SpecSource;
  spec: JsonValue;
}) => {
  const spec = useMemo(() => salvageSpec(stored), [stored]);

  return spec === null ? (
    <UnknownContribution title={source.part.title} />
  ) : (
    <SpecPanel context={context} params={params} source={source} spec={spec} />
  );
};

/**
 * A workspace plugin's section (`<pluginId>/<panelId>`): its panel read as the viewer sees the
 * plugin, drawn as a spec or run as a frame. A panel the plugin no longer has, or a spec nothing
 * of which this version can draw, says so in its place.
 */
export const WorkspacePluginPanel = ({
  context,
  pluginId,
  sectionId,
  title,
}: {
  context: PlaceContexts[AdditivePlaceId];
  pluginId: string;
  sectionId: string;
  title: string;
}) => {
  const workspace = useWorkspaceSlug();

  const { plugin } = useSuspenseQuery(
    orpc.plugins.get.queryOptions({ input: { pluginId, workspace } }),
  ).data;

  const panel =
    plugin.origin === "workspace"
      ? plugin.panels.find((candidate) => `${plugin.id}/${candidate.id}` === sectionId)
      : undefined;

  if (panel === undefined) {
    return <RemovedContribution title={title} />;
  }

  if (panel.body.kind === "frame") {
    return <FramePanel body={panel.body} context={specContextOf(context)} title={title} />;
  }

  const source = {
    pages: pageIndexOf(plugin.origin === "workspace" ? plugin.pages : []),
    part: { id: panel.id, kind: "panel", title },
    pluginId: plugin.id,
    pluginName: plugin.name,
  } satisfies SpecSource;

  return <SpecSection context={specContextOf(context)} source={source} spec={panel.body.spec} />;
};
