"use client";

import type { ReactNode } from "react";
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

import type { LayoutDoc, LayoutOp, ResolvedSection } from "@repo/contract/layout/layout-schema";
import type { SlotId } from "@repo/contract/plugin/slots";
import { isAdditiveSlot, slotsOf, SLOTS } from "@repo/contract/plugin/slots";

import { appRegistry } from "@/plugins/registry";

import { useLayoutEditorContext } from "./layout-editor";

/** How a slot reads in a "Move to …" item. */
const SLOT_NAMES: Record<SlotId, string> = {
  "home.main": "the home page",
  "record.aside": "sidebar",
  "record.tabs": "tabs",
  "shell.aside": "side panel",
  "shell.sidebar": "sidebar",
};

/** Whether the layer names the section: an item of its own, or a place in a pinned order. */
const layerNames = (doc: LayoutDoc, id: string) =>
  doc.items[id] !== undefined || Object.values(doc.order).some((ids) => ids?.includes(id));

/** The badges of a section in edit mode: why it doesn't show, and which layer set it. */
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
  /** Its place in the slot's placed sections. */
  index: number;
  section: ResolvedSection;
  /** The placed sections of its slot, in order. */
  siblings: readonly ResolvedSection[];
  slot: SlotId;
}

/**
 * A section in edit mode: a drag handle, its title and badges (Hidden · Plugin off · Doesn't
 * apply here · Set by Everyone/You), and a menu with every move the drag can make plus Hide or
 * Show, Configure… and Reset this section. Its content renders inert.
 */
export const SectionFrame = ({ children, index, section, siblings, slot }: SectionFrameProps) => {
  const { dispatch, draft, layout } = useLayoutEditorContext();
  const audience = draft?.audience ?? "me";
  const op = (next: LayoutOp) => dispatch({ op: next, type: "op" });
  const tabs = slot === "record.tabs";
  const previous = siblings[index - 1];
  const next = siblings[index + 1];
  const contribution = layout.contributions.find((candidate) => candidate.id === section.id);
  const declared = contribution?.default.slot ?? slot;
  const destinations = isAdditiveSlot(declared)
    ? slotsOf(layout.surface).filter((other) => other !== slot && isAdditiveSlot(other))
    : [];
  const panel = appRegistry.panel(section.id);
  const configurable =
    (contribution?.optionsSchema ?? null) !== null || (panel?.OptionsForm ?? null) !== null;
  const hidden = section.hiddenBy !== null;

  return (
    <SortableItem
      value={section.id}
      className={cn("flex flex-col gap-2 rounded-lg border bg-card p-2", hidden && "opacity-60")}
    >
      <div className="flex items-center gap-2">
        {isAdditiveSlot(slot) ? (
          <SortableItemHandle
            aria-label={`Drag ${section.title}`}
            className="rounded p-0.5 text-muted-foreground hover:bg-accent"
          >
            <GripVerticalIcon className="size-4" />
          </SortableItemHandle>
        ) : null}
        <Icon name={section.icon} className="size-4 text-muted-foreground" />
        <span className="text-sm font-medium">{section.title}</span>
        <SectionBadges section={section} />
        <DropdownMenu>
          <DropdownMenuTrigger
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
            {isAdditiveSlot(slot) ? (
              <>
                <DropdownMenuItem
                  disabled={!previous}
                  onClick={() =>
                    previous && op({ before: previous.id, id: section.id, op: "move" })
                  }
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
                    onClick={() => op({ id: section.id, op: "move", slot: destination })}
                  >
                    Move to {SLOT_NAMES[destination]}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
              </>
            ) : null}
            <DropdownMenuItem onClick={() => op({ id: section.id, op: hidden ? "show" : "hide" })}>
              {hidden ? "Show" : "Hide"}
            </DropdownMenuItem>
            {configurable ? (
              <DropdownMenuItem onClick={() => dispatch({ id: section.id, type: "configure" })}>
                Configure…
              </DropdownMenuItem>
            ) : null}
            {layerNames(layout.layers[audience].doc, section.id) ? (
              <DropdownMenuItem onClick={() => op({ id: section.id, op: "reset" })}>
                Reset this section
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
