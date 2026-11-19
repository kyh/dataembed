"use client";

import type { SpecContext, UiSpec } from "@repo/contract/plugin/ui-spec";

import { SpecNode } from "./spec-registry";
import { SpecScopeContext, useSpecData } from "./use-spec-data";

/**
 * A workspace plugin's spec panel: its bindings read as the viewer, its nodes drawn with the app's
 * components, its buttons writing through the viewer's client. `context` is the record page it
 * shows on (null on any other page).
 */
export const SpecPanel = ({ context, spec }: { context: SpecContext | null; spec: UiSpec }) => {
  const scope = useSpecData(spec.data, context);

  return (
    <SpecScopeContext value={scope}>
      <SpecNode node={spec.root} />
    </SpecScopeContext>
  );
};
