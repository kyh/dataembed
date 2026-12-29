"use client";

import { valueAt } from "@repo/contract/plugin/ui-spec";
import type { DataRef } from "@repo/contract/plugin/ui-spec-refs";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { isText } from "@repo/contract/value/value-schema";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { unreadable } from "@repo/plugin-sdk/read-state";
import { Skeleton } from "@repo/ui/components/skeleton";

import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { NO_VALUE } from "#/components/charts/measure-text.ts";

import { answerOf } from "./use-bound-rows.ts";
import { useBindings } from "./use-spec-data.ts";

export type Scalar = string | number | boolean | null;

export const isNumber = (value: JsonValue | DataRef | undefined): value is number =>
  typeof value === "number";

const isScalar = (value: JsonValue): value is Scalar => value === null || typeof value !== "object";

/**
 * A literal, or the one value a dataRef points at in its binding's answer: a query's rows by
 * column (`rows.0.won`), anything else's answer as it came. A binding Compare turned off shows
 * nothing.
 */
export const useShown = (value: string | number | DataRef) => {
  const bindingOf = useBindings();

  if (isText(value) || isNumber(value)) {
    return { data: value, kind: "ready" } satisfies ReadState<Scalar | undefined>;
  }

  const binding = bindingOf(value.$data);

  if (binding.status === "unavailable") {
    return unreadable(binding.reason);
  }

  if (binding.status === "off") {
    return { data: undefined, kind: "ready" } satisfies ReadState<Scalar | undefined>;
  }

  if (binding.read.kind !== "ready") {
    return binding.read;
  }

  const shown = valueAt(answerOf(binding.procedure, binding.input, binding.read.data), value.path);

  if (shown === undefined || isScalar(shown)) {
    return { data: shown, kind: "ready" } satisfies ReadState<Scalar | undefined>;
  }

  const at = value.path === undefined ? value.$data : `${value.$data}.${value.path}`;

  return unreadable(
    `${at} is ${Array.isArray(shown) ? "a list" : "an object"}: point path at one value`,
  );
};

/** A shown value as a number: null when there's none or it isn't one (text that reads as one counts). */
export const numberOf = (value: Scalar | undefined) => {
  if (isNumber(value)) {
    return Number.isFinite(value) ? value : null;
  }

  if (value !== undefined && isText(value) && value.trim() !== "") {
    const number = Number(value);

    return Number.isFinite(number) ? number : null;
  }

  return null;
};

export const textOf = (value: Scalar | undefined) => {
  if (value === undefined || value === null) {
    return NO_VALUE;
  }

  if (isNumber(value)) {
    return formatNumberCellValue(value);
  }

  if (isText(value)) {
    return value;
  }

  return value ? "Yes" : "No";
};

export const ShownText = ({ value }: { value: string | DataRef }) => {
  const shown = useShown(value);

  return shown.kind === "ready" ? (
    textOf(shown.data)
  ) : (
    <ReadFallback
      read={shown}
      loading={
        <span className="inline-block align-middle">
          <Skeleton className="h-4 w-24" />
        </span>
      }
    />
  );
};
