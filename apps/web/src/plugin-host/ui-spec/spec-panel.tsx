"use client";

import type { SpecFilterValue } from "@repo/contract/plugin/spec-filters";
import { calendarDateOf } from "@repo/contract/plugin/spec-filters";
import type { SpecContext, SpecParams, UiSpec } from "@repo/contract/plugin/ui-spec";
import { defaultFilterValuesOf } from "@repo/contract/plugin/ui-spec";
import { useState, useSyncExternalStore } from "react";

import { SpecChangeMenu } from "./spec-change-menu.tsx";
import { SpecNode } from "./spec-node.tsx";
import type { SpecSource } from "./use-spec-data.ts";
import { SpecFilterSetContext, SpecScopeContext, useSpecData } from "./use-spec-data.ts";

const NO_PARAMS: SpecParams = {};

const subscribeToClock = (listener: () => void) => {
  const timer = setInterval(listener, 60_000);

  return () => {
    clearInterval(timer);
  };
};

const EPOCH_DAY = "1970-01-01";

const useToday = () =>
  useSyncExternalStore(
    subscribeToClock,
    () => calendarDateOf(new Date()),
    () => EPOCH_DAY,
  );

/**
 * A workspace plugin's spec, as a panel or a page: its bindings read as the viewer, its nodes drawn
 * with the app's components, its buttons writing through the viewer's client. `context` is the
 * record page it shows on (null on any other page), `params` a page's URL params. Its filters start
 * at their defaults; a pick lasts while it is open. With a `source`, right-clicking a node offers to
 * change it with the copilot.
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
  const [picked, setPicked] = useState<ReadonlyMap<string, SpecFilterValue>>(new Map());
  const today = useToday();

  const values = new Map(
    [...defaultFilterValuesOf(spec)].map(([name, initial]) => {
      const pick = picked.get(name);

      return [name, pick?.kind === initial.kind ? pick : initial];
    }),
  );

  const scope = useSpecData(spec.data, {
    context,
    filters: { today, values },
    params,
    source,
  });

  const root = <SpecNode node={spec.root} path="root" />;

  return (
    <SpecScopeContext value={scope}>
      <SpecFilterSetContext
        value={(name, value) => {
          setPicked((current) => new Map([...current, [name, value]]));
        }}
      >
        {source === null ? root : <SpecChangeMenu source={source}>{root}</SpecChangeMenu>}
      </SpecFilterSetContext>
    </SpecScopeContext>
  );
};
