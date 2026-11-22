"use client";

import { useSearchParams } from "next/navigation";
import { lazy, useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import type { SortableMove } from "@repo/ui/components/sortable";
import { Sortable, SortableContent } from "@repo/ui/components/sortable";

import type {
  Layout,
  LayoutOp,
  ResolvedSection,
  ResolvedSlot,
} from "@repo/contract/layout/layout-schema";
import type { AdditiveSlotId, SlotId } from "@repo/contract/plugin/slots";
import { isWorkspacePluginId } from "@repo/contract/plugin/workspace-plugin-schema";
import type { SlotContexts } from "@repo/plugin-sdk/contributions/panels";
import { ContributionBoundary, UnknownContribution } from "@/plugin-host/contribution-boundary";
import { appRegistry } from "@/plugin-host/registry";

import { AddSectionMenu } from "./add-section-menu";
import { ConfigureSectionSheet } from "./configure-section-sheet";
import { EditableSection } from "./editable-section";
import { useLayoutEditorContext } from "./layout-editor";

const SLOT_PRESENTATION = {
  "home.main": "titled",
  "record.sidebar": "titled",
  "record.tabs": "tabs",
  "shell.sidePanel": "bare",
  "shell.sidebar": "bare",
} as const satisfies Record<SlotId, "bare" | "tabs" | "titled">;

/** A tab bar edits as a single row, like the tabs, so a drag and the arrow keys move along it. */
export const editLayoutOf = (slot: SlotId) =>
  SLOT_PRESENTATION[slot] === "tabs"
    ? ({ className: "flex gap-2 overflow-x-auto *:shrink-0", orientation: "horizontal" } as const)
    : ({ className: "flex flex-col gap-2", orientation: "vertical" } as const);

interface LayoutSlotProps<S extends AdditiveSlotId> {
  context: SlotContexts[S];
  slot: S;
}

const fieldsOf = (context: SlotContexts[AdditiveSlotId]) =>
  "fields" in context ? context.fields : [];

const WorkspacePluginPanel = lazy(async () => {
  const { WorkspacePluginPanel: Panel } = await import("@/plugin-host/workspace-plugin-panel");

  return { default: Panel };
});

const SectionPanel = <S extends AdditiveSlotId>({
  context,
  section,
}: {
  context: SlotContexts[S];
  section: ResolvedSection;
}) => {
  if (isWorkspacePluginId(section.pluginId)) {
    return (
      <ContributionBoundary id={section.id} title={section.title}>
        <WorkspacePluginPanel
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

/**
 * A drag as the move its section's menu sends: after the section it was dropped on when it went
 * down (or right), before it when it went up.
 */
export const dragMoveOf = (sections: readonly ResolvedSection[], { from, to }: SortableMove) => {
  const [moved, over] = [sections[from], sections[to]];

  if (!moved || !over) {
    return null;
  }

  return (
    from < to
      ? { after: over.id, id: moved.id, op: "move" }
      : { before: over.id, id: moved.id, op: "move" }
  ) satisfies LayoutOp | null;
};

const EditLayoutSlot = <S extends AdditiveSlotId>({
  context,
  resolved,
  slot,
}: {
  context: SlotContexts[S];
  resolved: ResolvedSlot;
  slot: S;
}) => {
  const { dispatch } = useLayoutEditorContext();
  const [configuringId, setConfiguringId] = useState<string | null>(null);
  const configuring = resolved.sections.find((section) => section.id === configuringId);
  const { className, orientation } = editLayoutOf(slot);

  return (
    <div className="flex flex-col gap-2">
      <Sortable
        orientation={orientation}
        value={resolved.sections}
        getItemValue={(section) => section.id}
        onValueChange={(_, move) => {
          const op = dragMoveOf(resolved.sections, move);

          if (op) {
            dispatch({ op, type: "op" });
          }
        }}
      >
        <SortableContent className={className}>
          {resolved.sections.map((section, index) => (
            <EditableSection
              key={section.id}
              index={index}
              section={section}
              siblings={resolved.sections}
              slot={slot}
              onConfigure={() => setConfiguringId(section.id)}
            >
              {SLOT_PRESENTATION[slot] === "tabs" || !section.shown ? undefined : (
                <SectionPanel context={context} section={section} />
              )}
            </EditableSection>
          ))}
        </SortableContent>
      </Sortable>
      <AddSectionMenu slot={slot} />
      {configuring ? (
        <ConfigureSectionSheet
          fields={fieldsOf(context)}
          context={context}
          section={configuring}
          onClose={() => setConfiguringId(null)}
        />
      ) : null}
    </div>
  );
};

const selectTab = (id: string) => {
  const params = new URLSearchParams(window.location.search);
  params.set("tab", id);
  window.history.replaceState(null, "", `?${params.toString()}`);
};

const LayoutSlotTabs = <S extends AdditiveSlotId>({ context, slot }: LayoutSlotProps<S>) => {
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

export const LayoutSlot = <S extends AdditiveSlotId>({ context, slot }: LayoutSlotProps<S>) => {
  const { layout, mode } = useLayoutEditorContext();
  const resolved = slotIn(layout.slots, slot);

  if (!resolved) {
    return null;
  }

  if (mode.kind === "editing") {
    return <EditLayoutSlot context={context} resolved={resolved} slot={slot} />;
  }

  if (SLOT_PRESENTATION[slot] === "tabs") {
    return <LayoutSlotTabs context={context} slot={slot} />;
  }

  const shown = resolved.sections.filter((section) => section.shown);

  return (
    <div className="flex flex-col gap-6">
      {shown.map((section) =>
        SLOT_PRESENTATION[slot] === "titled" ? (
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
