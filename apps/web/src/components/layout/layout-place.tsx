"use client";

import type {
  Layout,
  LayoutOp,
  ResolvedPlace,
  ResolvedSection,
} from "@repo/contract/layout/layout-schema";
import type { AdditivePlaceId, PlaceId } from "@repo/contract/plugin/places";
import { isWorkspacePluginId } from "@repo/contract/plugin/workspace-plugin-schema";
import type { PlaceContexts } from "@repo/plugin-sdk/contributions/panels";
import type { SortableMove } from "@repo/ui/components/sortable";
import { Sortable, SortableContent } from "@repo/ui/components/sortable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import { useSearchParams } from "next/navigation";
import { lazy, useState } from "react";

import { ContributionBoundary, UnknownContribution } from "#/plugin-host/contribution-boundary.tsx";
import { appRegistry } from "#/plugin-host/registry.ts";

import { AddSectionMenu } from "./add-section-menu.tsx";
import { ConfigureSectionSheet } from "./configure-section-sheet.tsx";
import { EditableSection } from "./editable-section.tsx";
import { useLayoutEditorContext } from "./layout-editor.tsx";

const PLACE_PRESENTATION = {
  home: "titled",
  "record.side": "titled",
  "record.tabs": "tabs",
  beside: "bare",
  rail: "bare",
  sidebar: "bare",
} as const satisfies Record<PlaceId, "bare" | "tabs" | "titled">;

/** A tab bar edits as a single row, like the tabs, so a drag and the arrow keys move along it. */
export const editLayoutOf = (place: PlaceId) =>
  PLACE_PRESENTATION[place] === "tabs"
    ? ({ className: "flex gap-2 overflow-x-auto *:shrink-0", orientation: "horizontal" } as const)
    : ({ className: "flex flex-col gap-2", orientation: "vertical" } as const);

interface LayoutPlaceProps<S extends AdditivePlaceId> {
  context: PlaceContexts[S];
  place: S;
}

const fieldsOf = (context: PlaceContexts[AdditivePlaceId]) =>
  "fields" in context ? context.fields : [];

const WorkspacePluginPanel = lazy(async () => {
  const { WorkspacePluginPanel: Panel } = await import("#/plugin-host/workspace-plugin-panel.tsx");

  return { default: Panel };
});

/** One section's panel, contained, as the host draws it in any place. */
export const SectionPanel = ({
  context,
  section,
}: {
  context: PlaceContexts[AdditivePlaceId];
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

const placeIn = (places: readonly ResolvedPlace[], place: PlaceId) =>
  places.find((candidate) => candidate.place === place);

export const shownSectionIds = ({ places }: Pick<Layout, "places">) =>
  places.flatMap((place) =>
    place.sections.filter((section) => section.shown).map((section) => section.id),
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

const EditLayoutPlace = <S extends AdditivePlaceId>({
  context,
  resolved,
  place,
}: {
  context: PlaceContexts[S];
  resolved: ResolvedPlace;
  place: S;
}) => {
  const { dispatch } = useLayoutEditorContext();
  const [configuringId, setConfiguringId] = useState<string | null>(null);
  const configuring = resolved.sections.find((section) => section.id === configuringId);
  const { className, orientation } = editLayoutOf(place);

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
              place={place}
              onConfigure={() => {
                setConfiguringId(section.id);
              }}
            >
              {PLACE_PRESENTATION[place] === "tabs" || !section.shown ? undefined : (
                <SectionPanel context={context} section={section} />
              )}
            </EditableSection>
          ))}
        </SortableContent>
      </Sortable>
      <AddSectionMenu place={place} />
      {configuring ? (
        <ConfigureSectionSheet
          fields={fieldsOf(context)}
          context={context}
          section={configuring}
          onClose={() => {
            setConfiguringId(null);
          }}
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

const LayoutPlaceTabs = <S extends AdditivePlaceId>({ context, place }: LayoutPlaceProps<S>) => {
  const { layout } = useLayoutEditorContext();
  const tab = useSearchParams().get("tab");
  const shown = placeIn(layout.places, place)?.sections.filter((section) => section.shown) ?? [];
  const [first] = shown;

  if (!first) {
    return null;
  }

  const value = shown.some((section) => section.id === tab) ? tab : first.id;

  return (
    <Tabs
      value={value}
      onValueChange={(next: string) => {
        selectTab(next);
      }}
    >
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

export const LayoutPlace = <S extends AdditivePlaceId>({ context, place }: LayoutPlaceProps<S>) => {
  const { layout, mode } = useLayoutEditorContext();
  const resolved = placeIn(layout.places, place);

  if (!resolved) {
    return null;
  }

  if (mode.kind === "editing") {
    return <EditLayoutPlace context={context} resolved={resolved} place={place} />;
  }

  if (PLACE_PRESENTATION[place] === "tabs") {
    return <LayoutPlaceTabs context={context} place={place} />;
  }

  const shown = resolved.sections.filter((section) => section.shown);

  return (
    <div className="flex flex-col gap-6">
      {shown.map((section) =>
        PLACE_PRESENTATION[place] === "titled" ? (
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
