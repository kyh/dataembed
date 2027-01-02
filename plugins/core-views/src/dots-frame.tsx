"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { countLabel } from "@repo/contract/record/record-schema";
import { formatCount } from "@repo/contract/text";
import { LoadMore, ReadFallback } from "@repo/plugin-sdk/app";
import { ItemSelect } from "@repo/ui/components/item-select";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useElementSize } from "@repo/ui/hooks/use-element-size";
import { cn } from "cn";
import { Suspense, useState } from "react";
import type { ReactNode } from "react";

import { legendOf } from "./dots.ts";
import type { ViewDots } from "./use-view-dots.ts";

export const FieldPicker = ({
  fields,
  label,
  none,
  onPick,
  value,
}: {
  fields: readonly Field[];
  label: string;
  /** What picking no field is called; without it one is always picked. */
  none?: string;
  onPick: (fieldId: string | undefined) => void;
  value: string | undefined;
}) => {
  const items = [
    ...(none === undefined ? [] : [{ label: none, value: "" }]),
    ...fields.map((field) => ({ label: field.label, value: field.id })),
  ];

  const chosen = items.find((item) => item.value === (value ?? ""));

  return fields.length === 0 ? null : (
    <ItemSelect
      size="sm"
      aria-label={label}
      items={items}
      placeholder={label}
      value={chosen?.value ?? null}
      onValueChange={(picked) => {
        onPick(picked === "" ? undefined : picked);
      }}
    >
      {chosen ? `${label}: ${chosen.label}` : null}
    </ItemSelect>
  );
};

/**
 * A view of dots: how many there are and a legend that picks one color out, beside the drawing,
 * which gets the room that's left.
 */
export const DotsFrame = ({
  children,
  colorField,
  dots,
  missing,
  noun,
  object,
  view,
}: {
  children: (room: { height: number; lit: string | null; width: number }) => ReactNode;
  colorField: Field | null;
  dots: readonly { group: string }[];
  /** How many of the records read have nowhere to draw, and why. */
  missing?: string;
  /** What the dots are, after their number. */
  noun: string;
  object: DataObject;
  view: ViewDots;
}) => {
  const { ref, size } = useElementSize();
  const [picked, setPicked] = useState<string | null>(null);
  const { filling, more, read, total } = view;

  if (read.kind !== "ready") {
    return <ReadFallback read={read} />;
  }

  const legend = legendOf(colorField, dots);
  const lit = legend.some(({ group }) => group === picked) ? picked : null;
  const partial = total !== null && view.records.length < total.count && !filling;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pt-2 pb-4 md:flex-row md:gap-8 md:pt-6">
      <aside className="flex shrink-0 flex-col gap-3 md:w-52 md:gap-5 md:overflow-y-auto">
        <div className="flex items-baseline gap-2 md:block">
          <p className="text-3xl font-medium tracking-tight tabular-nums md:text-5xl">
            {total === null ? formatCount(dots.length) : countLabel(total)}
          </p>
          <p className="text-sm text-muted-foreground md:mt-1">{noun}</p>
        </div>
        {legend.length > 0 ? (
          <ul
            aria-label={colorField?.label}
            className="-mx-4 flex gap-1 overflow-x-auto px-4 md:mx-0 md:-ms-2 md:flex-col md:gap-0 md:px-0"
          >
            {legend.map(({ count, fill, group, label }) => (
              <li key={group} className="shrink-0">
                <button
                  type="button"
                  aria-pressed={lit === group}
                  className={cn(
                    "flex h-7 w-full items-center gap-2 rounded-(--control-radius) px-2 text-sm transition-colors duration-90 outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50 touch:h-10",
                    lit === group && "bg-fill-selected",
                    lit !== null && lit !== group && "text-muted-foreground",
                  )}
                  onClick={() => {
                    setPicked(lit === group ? null : group);
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: fill }}
                  />
                  <span className="truncate">{label}</span>
                  <span className="ms-auto text-muted-foreground tabular-nums">
                    {formatCount(count)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {partial || missing !== undefined ? (
          <div className="space-y-2 text-xs text-muted-foreground">
            {missing === undefined ? null : <p>{missing}</p>}
            {partial ? (
              <>
                <p>Showing the first {formatCount(view.records.length)}.</p>
                <LoadMore more={more} />
              </>
            ) : null}
          </div>
        ) : null}
      </aside>
      <div ref={ref} className="relative min-h-64 min-w-0 flex-1 overflow-hidden">
        {size === null || filling ? (
          <Skeleton className="absolute inset-0 rounded-card bg-foreground/4" />
        ) : null}
        {!filling && dots.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No {object.labelPlural.toLowerCase()} to show here.
          </p>
        ) : null}
        {size !== null && !filling && dots.length > 0 ? (
          <div className="absolute inset-0">
            <Suspense fallback={<Skeleton className="size-full rounded-card bg-foreground/4" />}>
              {children({ ...size, lit })}
            </Suspense>
          </div>
        ) : null}
      </div>
    </div>
  );
};
