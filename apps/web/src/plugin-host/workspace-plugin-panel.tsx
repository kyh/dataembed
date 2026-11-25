"use client";

import type { AdditivePlaceId } from "@repo/contract/plugin/places";
import type { SpecContext } from "@repo/contract/plugin/ui-spec";
import type { JsonValue } from "@repo/contract/value/value-schema";
import type { PlaceContexts } from "@repo/plugin-sdk/contributions/panels";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import { RemovedContribution, UnknownContribution } from "./contribution-boundary";
import { FramePanel } from "./frame/frame-panel";
import { salvageSpec } from "./ui-spec/salvage-spec";
import { SpecPanel } from "./ui-spec/spec-panel";

const specContextOf = (context: PlaceContexts[AdditivePlaceId]) =>
  "recordId" in context ? { object: context.object.slug, recordId: context.recordId } : null;

const SpecSection = ({
  context,
  spec: stored,
  title,
}: {
  context: SpecContext | null;
  spec: JsonValue;
  title: string;
}) => {
  const spec = useMemo(() => salvageSpec(stored), [stored]);

  return spec === null ? (
    <UnknownContribution title={title} />
  ) : (
    <SpecPanel context={context} spec={spec} />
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

  return <SpecSection context={specContextOf(context)} spec={panel.body.spec} title={title} />;
};
