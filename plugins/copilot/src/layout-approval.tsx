"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRightIcon } from "lucide-react";

import type { LayoutTarget, UpdateLayoutInput } from "@repo/contract/layout/layout-schema";
import { useHost } from "@repo/plugin-sdk/app";

import { AUDIENCE_LABELS, describeLayoutChange } from "./layout-diff";

/** A slot's sections, in order, as one line. */
const sectionList = (titles: readonly string[]) => (titles.length > 0 ? titles.join(", ") : "—");

/**
 * What a `layouts_update` call asks to change, in its approval card: who it is for, one line per
 * op, then Before → After for each slot whose sections change. The stored layout is the page's
 * own read of it when it is cached (a record page's, by its object's slug), else read now; until
 * it is known, or when the ops no longer apply to it, the lines say what the call does. They are
 * the ops of one call, in the order they apply, keyed by place: an op has no id, and a line can
 * repeat.
 */
export const LayoutApproval = ({ input }: { input: UpdateLayoutInput }) => {
  const { orpc } = useHost();
  const target: LayoutTarget =
    input.object === undefined
      ? { surface: input.surface }
      : { object: input.object, surface: input.surface };
  const layout = useQuery(orpc.layouts.get.queryOptions({ input: target })).data?.layout ?? null;
  const change = describeLayoutChange(input, layout);
  return (
    <div className="flex flex-col gap-2">
      <p className="font-medium">{AUDIENCE_LABELS[change.audience]}</p>
      <ul className="flex list-disc flex-col gap-0.5 pl-4">
        {change.lines.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
      {change.slots && change.slots.length > 0 ? (
        <dl className="flex flex-col gap-1.5 rounded-md bg-muted/60 p-2">
          {change.slots.map((slot) => (
            <div key={slot.slot} className="flex flex-col gap-0.5">
              <dt className="text-muted-foreground">{slot.title}</dt>
              <dd className="flex flex-wrap items-center gap-1 wrap-break-word">
                <span>{sectionList(slot.before)}</span>
                <ArrowRightIcon className="size-3 shrink-0" aria-label="becomes" />
                <span className="font-medium">{sectionList(slot.after)}</span>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
};
