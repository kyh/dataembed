import type { JsonObject } from "../crm/value-schema";
import type { Audience, LayerSource } from "../layer/layer-schema";
import { AUDIENCES } from "../layer/layer-schema";
import type { LayoutSurface, SlotId } from "../plugin/slots";
import { isAdditiveSlot, SLOTS, slotsOf } from "../plugin/slots";
import type {
  Layout,
  LayoutContributionInfo,
  LayoutDiagnostic,
  LayoutDiagnosticCode,
  LayoutDoc,
  LayoutItem,
  ResolvedSection,
} from "./layout-schema";

export type OptionsParser = (
  id: string,
  options?: JsonObject,
) => { ok: true; options: JsonObject } | { message: string; ok: false };

export interface ResolveLayoutInput {
  contributions: readonly LayoutContributionInfo[];
  layers: Readonly<Record<Audience, LayoutDoc>>;
  parseOptions: OptionsParser;
  surface: LayoutSurface;
  through?: Audience;
}

export type ResolvedLayout = Pick<Layout, "diagnostics" | "offered" | "slots">;

export interface Placement {
  contribution: LayoutContributionInfo;
  hiddenBy: LayerSource | null;
  options: JsonObject;
  optionsFrom: LayerSource;
  placed: boolean;
  setBy: LayerSource;
  slot: SlotId;
}

export interface Arrangement {
  diagnostics: LayoutDiagnostic[];
  order: ReadonlyMap<SlotId, readonly string[]>;
  sections: ReadonlyMap<string, Readonly<Placement>>;
}

export const UNPLACED_ORDER = 100;

export const SURFACE_NAMES: Record<LayoutSurface, string> = {
  home: "the home page",
  record: "the record page",
  shell: "the sidebar and side panel",
};

const layersThrough = (through: Audience | undefined): readonly Audience[] =>
  through === undefined ? AUDIENCES : AUDIENCES.slice(0, AUDIENCES.indexOf(through) + 1);

const defaultOrderOf = (contribution: LayoutContributionInfo) =>
  contribution.default.placed ? contribution.default.order : UNPLACED_ORDER;

export const byDefaultPlace = (a: LayoutContributionInfo, b: LayoutContributionInfo) =>
  defaultOrderOf(a) - defaultOrderOf(b) || a.rank - b.rank;

const STATE_DIAGNOSTICS = {
  not_applicable: "NOT_APPLICABLE",
  plugin_off: "PLUGIN_OFF",
} as const satisfies Record<string, LayoutDiagnosticCode>;

const stateMessage = (contribution: LayoutContributionInfo) =>
  contribution.state === "plugin_off"
    ? `${contribution.title} is from ${contribution.plugin.name}, which is off: it shows again once the plugin is on.`
    : `${contribution.title} doesn't apply here: this object has no field it shows.`;

/** Why a section can't go into `target` on `surface`; null when it may. */
export const moveRefusal = (
  { default: { slot: declared }, title }: LayoutContributionInfo,
  target: SlotId,
  surface: LayoutSurface,
): string | null => {
  if (SLOTS[target].surface !== surface) {
    return `${SLOTS[target].title} isn't part of ${SURFACE_NAMES[surface]}.`;
  }
  if (!isAdditiveSlot(declared)) {
    return `${title} is the ${SLOTS[declared].title.toLowerCase()}, which holds one section: hide or show it instead.`;
  }
  if (!isAdditiveSlot(target)) {
    return `${SLOTS[target].title} holds one section: nothing moves into it.`;
  }
  return null;
};

const arranger = (input: ResolveLayoutInput) => {
  const { contributions, parseOptions, surface } = input;
  const slots = slotsOf(surface);
  const sections = new Map<string, Placement>();
  const order = new Map<SlotId, string[]>(slots.map((slot) => [slot, []]));
  for (const contribution of contributions.toSorted(byDefaultPlace)) {
    const parsed = parseOptions(contribution.id);
    sections.set(contribution.id, {
      contribution,
      hiddenBy: null,
      options: parsed.ok ? parsed.options : {},
      optionsFrom: "default",
      placed: contribution.default.placed,
      setBy: "default",
      slot: contribution.default.slot,
    });
    order.get(contribution.default.slot)?.push(contribution.id);
  }

  const diagnostics: LayoutDiagnostic[] = [];
  const reported = new Set<string>();
  const report = (layer: Audience, code: LayoutDiagnosticCode, id: string, message: string) => {
    const key = `${layer}\0${code}\0${id}`;
    if (!reported.has(key)) {
      reported.add(key);
      diagnostics.push({ code, id, layer, message });
    }
  };

  const referenced = (layer: Audience, id: string) => {
    const placement = sections.get(id);
    if (!placement) {
      report(
        layer,
        "UNKNOWN_SECTION",
        id,
        `"${id}" isn't a section of ${SURFACE_NAMES[surface]}: no plugin declares it (kept, not shown).`,
      );
      return null;
    }
    const { contribution } = placement;
    if (contribution.state !== "available") {
      report(layer, STATE_DIAGNOSTICS[contribution.state], id, stateMessage(contribution));
    }
    return placement;
  };

  const applySlot = (layer: Audience, placement: Placement, slot: SlotId) => {
    if (slot === placement.slot) {
      return;
    }
    const { id, title } = placement.contribution;
    if (moveRefusal(placement.contribution, slot, surface) !== null) {
      report(layer, "WRONG_SLOT", id, `${title} can't be in ${SLOTS[slot].title} here (ignored).`);
      return;
    }
    order.set(
      placement.slot,
      (order.get(placement.slot) ?? []).filter((other) => other !== id),
    );
    order.get(slot)?.push(id);
    placement.slot = slot;
  };

  const applyOptions = (layer: Audience, placement: Placement, options: JsonObject) => {
    const { id, title } = placement.contribution;
    const parsed = parseOptions(id, options);
    if (parsed.ok) {
      placement.options = parsed.options;
      placement.optionsFrom = layer;
    } else {
      report(
        layer,
        "OPTIONS_INVALID",
        id,
        `The options of ${title} no longer fit (${parsed.message}): the ones below apply.`,
      );
    }
  };

  const applyItem = (layer: Audience, id: string, item: LayoutItem) => {
    const placement = referenced(layer, id);
    if (!placement) {
      return;
    }
    placement.setBy = layer;
    if (item.slot !== undefined) {
      applySlot(layer, placement, item.slot);
    }
    if (item.hidden !== undefined) {
      placement.hiddenBy = item.hidden ? layer : null;
      placement.placed ||= !item.hidden;
    }
    if (item.options !== undefined) {
      applyOptions(layer, placement, item.options);
    }
  };

  const applyOrder = (layer: Audience, slot: SlotId, pinned: readonly string[]) => {
    const current = order.get(slot) ?? [];
    const first = [...new Set(pinned)].filter(
      (id) => referenced(layer, id) !== null && current.includes(id),
    );
    for (const id of first) {
      const placement = sections.get(id);
      if (placement) {
        placement.setBy = layer;
      }
    }
    order.set(slot, [...first, ...current.filter((id) => !first.includes(id))]);
  };

  const applyLayer = (layer: Audience, doc: LayoutDoc) => {
    for (const [id, item] of Object.entries(doc.items)) {
      applyItem(layer, id, item);
    }
    for (const slot of slots) {
      const pinned = doc.order[slot];
      if (pinned !== undefined) {
        applyOrder(layer, slot, pinned);
      }
    }
  };

  return { applyLayer, arrangement: (): Arrangement => ({ diagnostics, order, sections }) };
};

export const arrangeSections = (input: ResolveLayoutInput): Arrangement => {
  const { applyLayer, arrangement } = arranger(input);
  for (const layer of layersThrough(input.through)) {
    applyLayer(layer, input.layers[layer]);
  }
  return arrangement();
};

const isShown = (placement: Readonly<Placement>) =>
  placement.placed && placement.hiddenBy === null && placement.contribution.state === "available";

export const placementsIn = (arrangement: Arrangement, slot: SlotId): Readonly<Placement>[] =>
  (arrangement.order.get(slot) ?? []).flatMap((id) => {
    const placement = arrangement.sections.get(id);
    return placement ? [placement] : [];
  });

const toResolvedSection = (placement: Readonly<Placement>): ResolvedSection => ({
  hiddenBy: placement.hiddenBy,
  icon: placement.contribution.icon,
  id: placement.contribution.id,
  options: placement.options,
  optionsFrom: placement.optionsFrom,
  pluginId: placement.contribution.plugin.id,
  setBy: placement.setBy,
  shown: isShown(placement),
  state: placement.contribution.state,
  title: placement.contribution.title,
});

export const resolveLayout = (input: ResolveLayoutInput): ResolvedLayout => {
  const arrangement = arrangeSections(input);
  const slotIds = slotsOf(input.surface);
  return {
    diagnostics: arrangement.diagnostics,
    offered: slotIds.flatMap((slot) =>
      placementsIn(arrangement, slot)
        .filter(
          (placement) => !placement.placed && placement.contribution.state !== "not_applicable",
        )
        .map((placement) => placement.contribution.id),
    ),
    slots: slotIds.map((slot) => {
      const placed = placementsIn(arrangement, slot).filter((placement) => placement.placed);
      return {
        occupant: isAdditiveSlot(slot) ? null : (placed.find(isShown)?.contribution.id ?? null),
        sections: placed.map(toResolvedSection),
        slot,
      };
    }),
  };
};
