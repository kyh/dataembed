"use client";

import { useSearchParams } from "next/navigation";
import { lazy, useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import { Sortable, SortableContent } from "@repo/ui/components/sortable";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type {
  Layout,
  LayoutOp,
  ResolvedSection,
  ResolvedSlot,
} from "@repo/contract/layout/layout-schema";
import type { SlotId } from "@repo/contract/plugin/slots";
import { isWorkspacePluginId } from "@repo/contract/plugin/workspace-plugin-schema";
import type { SlotContexts } from "@repo/plugin-sdk/contributions/panels";
import { ContributionBoundary, UnknownContribution } from "@/plugins/contribution-boundary";
import { appRegistry } from "@/plugins/registry";

import { AddSectionMenu } from "./add-section-menu";
import { ConfigureSectionSheet } from "./configure-section-sheet";
import { useLayoutEditorContext } from "./layout-editor";
import type { PageSlot } from "./section-frame";
import { SectionFrame } from "./section-frame";

const SLOT_FRAMES = {
  "home.main": "titled",
  "record.aside": "bare",
  "record.tabs": "tabs",
  "shell.aside": "bare",
  "shell.sidebar": "bare",
} as const satisfies Record<SlotId, "bare" | "tabs" | "titled">;

/** A tab bar edits as a single row, like the tabs, so a drag and the arrow keys move along it. */
const EDIT_LAYOUTS = {
  bare: { className: "flex flex-col gap-2", orientation: "vertical" },
  tabs: { className: "flex gap-2 overflow-x-auto *:shrink-0", orientation: "horizontal" },
  titled: { className: "flex flex-col gap-2", orientation: "vertical" },
} as const satisfies Record<
  (typeof SLOT_FRAMES)[SlotId],
  { className: string; orientation: "horizontal" | "vertical" }
>;

export const editLayoutOf = (slot: SlotId) => EDIT_LAYOUTS[SLOT_FRAMES[slot]];

interface SlotProps<S extends PageSlot> {
  context: SlotContexts[S];
  slot: S;
}

const attributesOf = (context: SlotContexts[PageSlot]): readonly Attribute[] =>
  "attributes" in context ? context.attributes : [];

const WorkspacePanel = lazy(async () => {
  const { WorkspacePanel: Panel } = await import("@/plugins/workspace-panel");
  return { default: Panel };
});

const SectionPanel = <S extends PageSlot>({
  context,
  section,
}: {
  context: SlotContexts[S];
  section: ResolvedSection;
}) => {
  if (isWorkspacePluginId(section.pluginId)) {
    return (
      <ContributionBoundary id={section.id} title={section.title}>
        <WorkspacePanel
          context={context}
          pluginId={section.pluginId}
          sectionId={section.id}
          title={section.title}
        />
      </ContributionBoundary>
    );
  }
  const panel = appRegistry.panel(section.id);
  if (!panel) {
    return <UnknownContribution title={section.title} />;
  }
  return (
    <ContributionBoundary id={section.id} title={section.title}>
      <panel.Component context={context} options={section.options} />
    </ContributionBoundary>
  );
};

const slotIn = (slots: readonly ResolvedSlot[], slot: SlotId) =>
  slots.find((candidate) => candidate.slot === slot);

export const shownSectionIds = ({ slots }: Pick<Layout, "slots">) =>
  slots.flatMap((slot) =>
    slot.sections.filter((section) => section.shown).map((section) => section.id),
  );

/** The one section a dragged list moved, and where to: right before or after a neighbour. */
const moveOf = (before: readonly string[], after: readonly string[]): LayoutOp | null => {
  const id = after.find((candidate, index) => {
    const rest = after.filter((other) => other !== candidate);
    return (
      before.indexOf(candidate) !== index &&
      rest.every((other, at) => before.filter((kept) => kept !== candidate)[at] === other)
    );
  });
  if (id === undefined) {
    return null;
  }
  const at = after.indexOf(id);
  const next = after[at + 1];
  const previous = after[at - 1];
  if (next !== undefined) {
    return { before: next, id, op: "move" };
  }
  return previous === undefined ? null : { after: previous, id, op: "move" };
};

const EditSlot = <S extends PageSlot>({
  context,
  resolved,
  slot,
}: {
  context: SlotContexts[S];
  resolved: ResolvedSlot;
  slot: S;
}) => {
  const { dispatch } = useLayoutEditorContext();
  // Here, not in the editor: this unmounts whenever edit mode ends or pauses, so a section's sheet
  // never reopens unasked when it carries on.
  const [configuringId, setConfiguringId] = useState<string | null>(null);
  const ids = resolved.sections.map((section) => section.id);
  const configuring = resolved.sections.find((section) => section.id === configuringId);
  const { className, orientation } = editLayoutOf(slot);
  return (
    <div className="flex flex-col gap-2">
      <Sortable
        orientation={orientation}
        value={resolved.sections}
        getItemValue={(section) => section.id}
        onValueChange={(sections) => {
          const op = moveOf(
            ids,
            sections.map((section) => section.id),
          );
          if (op) {
            dispatch({ op, type: "op" });
          }
        }}
      >
        <SortableContent className={className}>
          {resolved.sections.map((section, index) => (
            <SectionFrame
              key={section.id}
              index={index}
              section={section}
              siblings={resolved.sections}
              slot={slot}
              onConfigure={() => setConfiguringId(section.id)}
            >
              {SLOT_FRAMES[slot] === "tabs" || !section.shown ? undefined : (
                <SectionPanel context={context} section={section} />
              )}
            </SectionFrame>
          ))}
        </SortableContent>
      </Sortable>
      <AddSectionMenu slot={slot} />
      {configuring ? (
        <ConfigureSectionSheet
          attributes={attributesOf(context)}
          context={context}
          section={configuring}
          onClose={() => setConfiguringId(null)}
        />
      ) : null}
    </div>
  );
};

/** `replaceState`, like a view: a tab switch isn't a history entry. */
const selectTab = (id: string) => {
  const params = new URLSearchParams(window.location.search);
  params.set("tab", id);
  window.history.replaceState(null, "", `?${params.toString()}`);
};

const SlotTabs = <S extends PageSlot>({ context, slot }: SlotProps<S>) => {
  const { layout } = useLayoutEditorContext();
  const tab = useSearchParams().get("tab");
  const shown = slotIn(layout.slots, slot)?.sections.filter((section) => section.shown) ?? [];
  const [first] = shown;
  if (!first) {
    return null;
  }
  const value = shown.some((section) => section.id === tab) ? tab : first.id;
  return (
    <Tabs value={value} onValueChange={(next: string) => selectTab(next)}>
      <TabsList variant="line" className="max-w-full justify-start overflow-x-auto">
        {shown.map((section) => (
          <TabsTrigger key={section.id} value={section.id} className="flex-none">
            {section.title}
          </TabsTrigger>
        ))}
      </TabsList>
      {shown.map((section) => (
        <TabsContent key={section.id} value={section.id}>
          <SectionPanel context={context} section={section} />
        </TabsContent>
      ))}
    </Tabs>
  );
};

export const Slot = <S extends PageSlot>({ context, slot }: SlotProps<S>) => {
  const { layout, mode } = useLayoutEditorContext();
  const resolved = slotIn(layout.slots, slot);
  if (!resolved) {
    return null;
  }
  if (mode.kind === "editing") {
    return <EditSlot context={context} resolved={resolved} slot={slot} />;
  }
  if (SLOT_FRAMES[slot] === "tabs") {
    return <SlotTabs context={context} slot={slot} />;
  }
  const shown = resolved.sections.filter((section) => section.shown);
  return (
    <div className="flex flex-col gap-6">
      {shown.map((section) =>
        SLOT_FRAMES[slot] === "titled" ? (
          <section key={section.id} aria-label={section.title} className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold">{section.title}</h2>
            <SectionPanel context={context} section={section} />
          </section>
        ) : (
          <SectionPanel key={section.id} context={context} section={section} />
        ),
      )}
    </div>
  );
};
