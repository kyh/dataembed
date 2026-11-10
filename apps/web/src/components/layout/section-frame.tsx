"use client";

import { useEffect, useRef } from "react";
import type { ComponentType, ReactNode } from "react";
import { EllipsisIcon, GripVerticalIcon } from "lucide-react";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Icon } from "@repo/ui/components/icon";
import { SortableItem, SortableItemHandle } from "@repo/ui/components/sortable";
import { cn } from "cn";

import type {
  LayoutContributionInfo,
  LayoutDoc,
  LayoutOp,
  ResolvedSection,
} from "@repo/contract/layout/layout-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { SlotId } from "@repo/contract/plugin/slots";
import { slotsOf, SLOTS } from "@repo/contract/plugin/slots";
import { useMayCall } from "@repo/plugin-sdk/app";
import type { HostPanelOptionsFormProps } from "@repo/plugin-sdk/contributions/panels";
import { parseObjectSchema } from "@/components/forms/json-schema";
import { appRegistry } from "@/plugins/registry";

import { useLayoutEditorContext } from "./layout-editor";

/** The side panel is the shell's `ShellAside`: it frames nothing. */
export type PageSlot = Exclude<SlotId, "shell.aside">;

const isPageSlot = (slot: SlotId): slot is PageSlot => slot !== "shell.aside";

const SLOT_NAMES: Record<PageSlot, string> = {
  "home.main": "the home page",
  "record.aside": "sidebar",
  "record.tabs": "tabs",
  "shell.sidebar": "sidebar",
};

/** Whether the layer names the section: an item of its own, or a place in a pinned order. */
const layerNames = (doc: LayoutDoc, id: string) =>
  doc.items[id] !== undefined || Object.values(doc.order).some((ids) => ids?.includes(id));

const SectionBadges = ({ section }: { section: ResolvedSection }) => (
  <span className="flex flex-wrap items-center gap-1">
    {section.hiddenBy === null ? null : <Badge variant="secondary">Hidden</Badge>}
    {section.state === "plugin_off" ? <Badge variant="outline">Plugin off</Badge> : null}
    {section.state === "not_applicable" ? (
      <Badge variant="outline">Doesn&apos;t apply here</Badge>
    ) : null}
    {section.setBy === "default" ? null : (
      <Badge variant="outline">Set by {section.setBy === "me" ? "You" : "Everyone"}</Badge>
    )}
  </span>
);

interface SectionFrameProps {
  /** The section's content, shown inert (none for a tab: its frame is a chip). */
  children?: ReactNode;
  index: number;
  onConfigure: () => void;
  section: ResolvedSection;
  siblings: readonly ResolvedSection[];
  slot: PageSlot;
}

export type OptionsEditor =
  | { Form: ComponentType<HostPanelOptionsFormProps>; kind: "custom" }
  | { kind: "schema"; schema: JsonObject };

/**
 * How a section's options are edited: the panel's own form, else one from its options' JSON
 * Schema; null when there's nothing to edit. A workspace plugin's section has none: what it shows
 * changes with the plugin itself.
 */
export const optionsEditorOf = (
  contribution: LayoutContributionInfo | undefined,
): OptionsEditor | null => {
  if (contribution === undefined || contribution.plugin.origin === "workspace") {
    return null;
  }
  const Form = appRegistry.panel(contribution.id)?.OptionsForm ?? null;
  if (Form !== null) {
    return { Form, kind: "custom" };
  }
  const schema = contribution.optionsSchema;
  return schema !== null && parseObjectSchema(schema).fields.length > 0
    ? { kind: "schema", schema }
    : null;
};

export const SectionFrame = ({
  children,
  index,
  onConfigure,
  section,
  siblings,
  slot,
}: SectionFrameProps) => {
  const { dispatch, layout, moveFocus, reset, saveForEveryone } = useLayoutEditorContext();
  const mayShare = useMayCall(["layouts", "saveForEveryone"]);
  const menu = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    moveFocus.frameMounted(section.id, menu.current);
  }, [moveFocus, section.id]);
  const op = (next: LayoutOp) => dispatch({ op: next, type: "op" });
  const tabs = slot === "record.tabs";
  const previous = siblings[index - 1];
  const next = siblings[index + 1];
  const contribution = layout.contributions.find((candidate) => candidate.id === section.id);
  const destinations = slotsOf(layout.surface)
    .filter(isPageSlot)
    .filter((other) => other !== slot);
  const configurable = optionsEditorOf(contribution) !== null;
  const hidden = section.hiddenBy !== null;
  const mine = layerNames(layout.layers.me.doc, section.id);
  const everyones = layerNames(layout.layers.everyone.doc, section.id);

  return (
    <SortableItem
      value={section.id}
      className={cn("flex flex-col gap-2 rounded-lg border bg-card p-2", hidden && "opacity-60")}
    >
      <div className="flex items-center gap-2">
        <SortableItemHandle
          aria-label={`Drag ${section.title}`}
          className="rounded p-0.5 text-muted-foreground hover:bg-accent"
        >
          <GripVerticalIcon className="size-4" />
        </SortableItemHandle>
        <Icon name={section.icon} className="size-4 text-muted-foreground" />
        <span className="text-sm font-medium">{section.title}</span>
        <SectionBadges section={section} />
        <DropdownMenu>
          <DropdownMenuTrigger
            ref={menu}
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                className="ml-auto"
                aria-label={`${section.title} options`}
              />
            }
          >
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              disabled={!previous}
              onClick={() => previous && op({ before: previous.id, id: section.id, op: "move" })}
            >
              {tabs ? "Move left" : "Move up"}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!next}
              onClick={() => next && op({ after: next.id, id: section.id, op: "move" })}
            >
              {tabs ? "Move right" : "Move down"}
            </DropdownMenuItem>
            {destinations.map((destination) => (
              <DropdownMenuItem
                key={destination}
                onClick={() => {
                  moveFocus.follow(section.id);
                  op({ id: section.id, op: "move", slot: destination });
                }}
              >
                Move to {SLOT_NAMES[destination]}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => op({ id: section.id, op: hidden ? "show" : "hide" })}>
              {hidden ? "Show" : "Hide"}
            </DropdownMenuItem>
            {configurable ? (
              <DropdownMenuItem onClick={onConfigure}>Configure…</DropdownMenuItem>
            ) : null}
            {mine ? (
              <DropdownMenuItem onClick={() => op({ id: section.id, op: "reset" })}>
                Reset this section
              </DropdownMenuItem>
            ) : null}
            {mayShare && (mine || everyones) ? <DropdownMenuSeparator /> : null}
            {mayShare && mine ? (
              <DropdownMenuItem onClick={() => saveForEveryone(section.id)}>
                Save for everyone
              </DropdownMenuItem>
            ) : null}
            {mayShare && everyones ? (
              <DropdownMenuItem onClick={() => reset("everyone", section.id)}>
                Reset for everyone
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {children === undefined ? null : (
        <div inert className="pointer-events-none select-none" aria-label={SLOTS[slot].title}>
          {children}
        </div>
      )}
    </SortableItem>
  );
};
