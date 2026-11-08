/**
 * Resolves a layout: the surface's declared panels in their default places, then the `everyone`
 * layer, then the `me` layer. Pure, so the server and the edit mode's preview compute the same
 * arrangement.
 */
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

/** Parses a section's stored options with its schema (defaults filled), or says why not. */
export type OptionsParser = (
  id: string,
  options?: JsonObject,
) => { ok: true; options: JsonObject } | { message: string; ok: false };

export interface ResolveLayoutInput {
  contributions: readonly LayoutContributionInfo[];
  layers: Readonly<Record<Audience, LayoutDoc>>;
  parseOptions: OptionsParser;
  surface: LayoutSurface;
  /** Apply the layers up to this one (the "Everyone" preview leaves "me" out). Default: all. */
  through?: Audience;
}

export type ResolvedLayout = Pick<Layout, "diagnostics" | "offered" | "slots">;

/**
 * For a diff of placement only (the copilot's approval card): options pass as given. The server
 * parses them on write, so nothing trusts this parser's answer.
 */
export const keepOptions: OptionsParser = (_id, options) => ({ ok: true, options: options ?? {} });

/** Where a section stands once some layers applied. */
export interface Placement {
  contribution: LayoutContributionInfo;
  hidden: boolean;
  hiddenBy: LayerSource | null;
  options: JsonObject;
  optionsFrom: LayerSource;
  placed: boolean;
  setBy: LayerSource;
  slot: SlotId;
}

/** Every declared section of the surface and each slot's order, placed or not. */
export interface Arrangement {
  diagnostics: LayoutDiagnostic[];
  /** Each slot of the surface: its sections' ids in order, placed or not. */
  order: ReadonlyMap<SlotId, readonly string[]>;
  sections: ReadonlyMap<string, Readonly<Placement>>;
}

/** An unplaced section sorts as if declared at this order (the DTO's `default.order` for one). */
export const UNPLACED_ORDER = 100;

/** How a surface reads in messages. */
export const SURFACE_NAMES: Record<LayoutSurface, string> = {
  home: "the home page",
  record: "the record page",
  shell: "the sidebar and side panel",
};

const layersThrough = (through: Audience | undefined): readonly Audience[] =>
  through === undefined ? AUDIENCES : AUDIENCES.slice(0, AUDIENCES.indexOf(through) + 1);

const defaultOrderOf = (contribution: LayoutContributionInfo) =>
  contribution.default.placed ? contribution.default.order : UNPLACED_ORDER;

/** Sections in their default order: by declared order (unplaced last), then by bundled rank. */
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

/** Whether a stored slot may hold this section on this surface (both slots additive). */
const mayMoveTo = (placement: Placement, slot: SlotId, surface: LayoutSurface) =>
  SLOTS[slot].surface === surface &&
  isAdditiveSlot(slot) &&
  isAdditiveSlot(placement.contribution.default.slot);

/** The arrangement being built, one layer at a time. */
const arranger = (input: ResolveLayoutInput) => {
  const { contributions, parseOptions, surface } = input;
  const slots = slotsOf(surface);
  const sections = new Map<string, Placement>();
  const order = new Map<SlotId, string[]>(slots.map((slot) => [slot, []]));
  for (const contribution of contributions.toSorted(byDefaultPlace)) {
    const parsed = parseOptions(contribution.id);
    sections.set(contribution.id, {
      contribution,
      hidden: false,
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

  /** The section a layer names, reporting one that is unknown or can't show. */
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
    if (!mayMoveTo(placement, slot, surface)) {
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
      placement.hidden = item.hidden;
      placement.hiddenBy = item.hidden ? layer : null;
      placement.placed ||= !item.hidden;
    }
    if (item.options !== undefined) {
      applyOptions(layer, placement, item.options);
    }
  };

  /** A layer's pinned order: the ids it names that are in the slot now go first, in its order. */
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

/**
 * The surface's sections after the layers up to `through`, every one of them (placed or not),
 * with each slot's order and what couldn't be applied. `resolveLayout` presents it; applying ops
 * reads it to know where a section is now.
 */
export const arrangeSections = (input: ResolveLayoutInput): Arrangement => {
  const { applyLayer, arrangement } = arranger(input);
  for (const layer of layersThrough(input.through)) {
    applyLayer(layer, input.layers[layer]);
  }
  return arrangement();
};

/** Placed, not hidden, its plugin on and its `when` holding. */
const isShown = (placement: Readonly<Placement>) =>
  placement.placed && !placement.hidden && placement.contribution.state === "available";

/** A slot's sections in order, placed or not. */
export const placementsIn = (arrangement: Arrangement, slot: SlotId): Readonly<Placement>[] =>
  (arrangement.order.get(slot) ?? []).flatMap((id) => {
    const placement = arrangement.sections.get(id);
    return placement ? [placement] : [];
  });

const toResolvedSection = (placement: Readonly<Placement>): ResolvedSection => ({
  hiddenBy: placement.hidden ? placement.hiddenBy : null,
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

/**
 * The layout as it shows: each slot of the surface in catalog order with its placed sections in
 * order (an exclusive slot's occupant is its first shown section; hiding it leaves none), the
 * sections offered to add (placed nowhere and able to apply here), and the diagnostics.
 */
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
