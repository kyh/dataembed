"use client";

import type { SpecContext, SpecParams, UiSpec } from "@repo/contract/plugin/ui-spec";

import { SpecChangeMenu } from "./spec-change-menu.tsx";
import { SpecNode } from "./spec-node.tsx";
import type { SpecSource } from "./use-spec-data.ts";
import { SpecScopeContext, useSpecData } from "./use-spec-data.ts";

const NO_PARAMS: SpecParams = {};

/**
 * A workspace plugin's spec, as a panel or a page: its bindings read as the viewer, its nodes drawn
 * with the app's components, its buttons writing through the viewer's client. `context` is the
 * record page it shows on (null on any other page), `params` a page's URL params. With a `source`,
 * right-clicking a node offers to change it with the copilot.
 */
export const SpecPanel = ({
  context,
  params = NO_PARAMS,
  source = null,
  spec,
}: {
  context: SpecContext | null;
  params?: SpecParams;
  source?: SpecSource | null;
  spec: UiSpec;
}) => {
  const scope = useSpecData(spec.data, { context, params, source });
  const root = <SpecNode node={spec.root} path="root" />;

  return (
    <SpecScopeContext value={scope}>
      {source === null ? root : <SpecChangeMenu source={source}>{root}</SpecChangeMenu>}
    </SpecScopeContext>
  );
};
