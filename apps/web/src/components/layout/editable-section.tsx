"use client";

import type {
  LayoutContributionSummary,
  LayoutDoc,
  LayoutOp,
  ResolvedSection,
} from "@repo/contract/layout/layout-schema";
import type { AdditivePlaceId } from "@repo/contract/plugin/places";
import { isAdditivePlace, PLACES, placesOf } from "@repo/contract/plugin/places";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { HostPanelOptionsFormProps } from "@repo/plugin-sdk/contributions/panels";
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
import { EllipsisIcon, GripVerticalIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import type { ComponentType, ReactNode } from "react";

import { parseObjectSchema } from "#/components/forms/json-schema.ts";
import { appRegistry } from "#/plugin-host/registry.ts";

import { useLayoutEditorContext } from "./layout-editor.tsx";

const layerNames = (doc: LayoutDoc, id: string) => doc.items[id] !== undefined;

const SectionBadges = ({
  everyones,
  mine,
  section,
}: {
  everyones: boolean;
  mine: boolean;
  section: ResolvedSection;
}) => (
  <span className="flex flex-wrap items-center gap-1">
    {section.hiddenBy === null ? null : <Badge variant="secondary">Hidden</Badge>}
    {section.state === "plugin_off" ? <Badge variant="outline">Plugin off</Badge> : null}
    {section.state === "not_applicable" ? (
      <Badge variant="outline">Doesn&apos;t apply here</Badge>
    ) : null}
    {mine || everyones ? <Badge variant="outline">{mine ? "Just me" : "Everyone"}</Badge> : null}
  </span>
);

interface EditableSectionProps {
  /** The section's content, shown inert (none for a tab: it edits as a chip). */
  children?: ReactNode;
  index: number;
  onConfigure: () => void;
  section: ResolvedSection;
  siblings: readonly ResolvedSection[];
  place: AdditivePlaceId;
}

type OptionsEditor =
  | { Form: ComponentType<HostPanelOptionsFormProps>; kind: "custom" }
  | { kind: "schema"; schema: JsonObject };

/**
 * How a section's options are edited: the panel's own form, else one from its options' JSON
 * Schema; null when there's nothing to edit. A workspace plugin's section has none: what it shows
 * changes with the plugin itself.
 */
export const optionsEditorOf = (contribution: LayoutContributionSummary | undefined) => {
  if (contribution === undefined || contribution.plugin.origin === "workspace") {
    return null;
  }

  const Form = appRegistry.panel(contribution.id)?.OptionsForm ?? null;

  if (Form !== null) {
    return { Form, kind: "custom" } satisfies OptionsEditor | null;
  }

  const schema = contribution.optionsSchema;

  return (
    schema !== null && parseObjectSchema(schema).items.length > 0
      ? { kind: "schema", schema }
      : null
  ) satisfies OptionsEditor | null;
};

export const EditableSection = ({
  children,
  index,
  onConfigure,
  section,
  siblings,
  place,
}: EditableSectionProps) => {
  const { dispatch, layout, moveFocus, resetForEveryone, saveForEveryone } =
    useLayoutEditorContext();

  const menu = useRef<HTMLButtonElement>(null);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- DOM focus: the section a "Move to" moved gives its menu focus as it mounts in its new place (`moveFocus`); the handler that moved it ran before this menu was there
  useEffect(() => {
    moveFocus.mounted(section.id, menu.current);
  }, [moveFocus, section.id]);

  const op = (next: LayoutOp) => {
    dispatch({ op: next, type: "op" });
  };

  const tabs = place === "record.tabs";
  const previous = siblings[index - 1];
  const next = siblings[index + 1];
  const contribution = layout.contributions.find((candidate) => candidate.id === section.id);

  const destinations = placesOf(layout.surface)
    .filter(isAdditivePlace)
    .filter((other) => other !== place);

  const configurable = optionsEditorOf(contribution) !== null;
  const hidden = section.hiddenBy !== null;
  const mine = layerNames(layout.layers.me.doc, section.id);
  const everyones = layerNames(layout.layers.everyone.doc, section.id);
  const shareMine = mine ? saveForEveryone : undefined;
  const resetEveryones = everyones ? resetForEveryone : undefined;

  return (
    <SortableItem
      value={section.id}
      className={cn(
        "flex flex-col gap-2 rounded-card border bg-fill-hover p-2",
        hidden && "opacity-60",
      )}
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
        <SectionBadges everyones={everyones} mine={mine} section={section} />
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
              onClick={() => {
                if (previous) {
                  op({ before: previous.id, id: section.id, op: "move" });
                }
              }}
            >
              {tabs ? "Move left" : "Move up"}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!next}
              onClick={() => {
                if (next) {
                  op({ after: next.id, id: section.id, op: "move" });
                }
              }}
            >
              {tabs ? "Move right" : "Move down"}
            </DropdownMenuItem>
            {destinations.map((destination) => (
              <DropdownMenuItem
                key={destination}
                onClick={() => {
                  moveFocus.follow(section.id);
                  op({ id: section.id, op: "move", place: destination });
                }}
              >
                Move to {PLACES[destination].title}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                op({ id: section.id, op: hidden ? "show" : "hide" });
              }}
            >
              {hidden ? "Show" : "Hide"}
            </DropdownMenuItem>
            {configurable ? (
              <DropdownMenuItem onClick={onConfigure}>Configure…</DropdownMenuItem>
            ) : null}
            {mine ? (
              <DropdownMenuItem
                onClick={() => {
                  op({ id: section.id, op: "reset" });
                }}
              >
                Reset this section
              </DropdownMenuItem>
            ) : null}
            {shareMine || resetEveryones ? <DropdownMenuSeparator /> : null}
            {shareMine ? (
              <DropdownMenuItem
                onClick={() => {
                  shareMine(section.id);
                }}
              >
                Save for everyone
              </DropdownMenuItem>
            ) : null}
            {resetEveryones ? (
              <DropdownMenuItem
                onClick={() => {
                  resetEveryones(section.id);
                }}
              >
                Reset for everyone
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {children === undefined ? null : (
        <div inert className="pointer-events-none select-none" aria-label={PLACES[place].title}>
          {children}
        </div>
      )}
    </SortableItem>
  );
};
