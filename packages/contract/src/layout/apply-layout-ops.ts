/**
 * Applies layout ops (hide, show, move, configure, reset) to one layer's document. Pure: the
 * service applies them on write, the edit mode to preview ops on their way.
 */
import type { Audience } from "../layer/layer-schema";
import type { SlotId } from "../plugin/slots";
import { isAdditiveSlot, SLOT_IDS, SLOTS, slotsOf } from "../plugin/slots";
import type { LayoutContributionInfo, LayoutDoc, LayoutItem, LayoutOp } from "./layout-schema";
import { EMPTY_LAYOUT_DOC, layoutDocSchema, MAX_SECTION_OPTIONS_CHARS } from "./layout-schema";
import type { ResolveLayoutInput } from "./resolve-layout";
import { arrangeSections, placementsIn, SURFACE_NAMES } from "./resolve-layout";

export interface ApplyLayoutOpsInput extends Omit<ResolveLayoutInput, "through"> {
  /** The layer the ops change (the layers below it are read to know where sections are). */
  audience: Audience;
  ops: readonly LayoutOp[];
}

export type AppliedOps =
  | { doc: LayoutDoc; ok: true }
  | { index: number; message: string; ok: false };

type Step = { doc: LayoutDoc; ok: true } | { message: string; ok: false };

const refused = (message: string): Step => ({ message, ok: false });

/** How a slot reads in a sentence ("Move Activity to the sidebar"). */
const SLOT_PHRASES: Record<SlotId, string> = {
  "home.main": "the home page",
  "record.aside": "the sidebar",
  "record.tabs": "the tabs",
  "shell.aside": "the side panel",
  "shell.sidebar": "the sidebar",
};

/** An item without its unset keys, so documents compare equal whatever wrote them. */
const cleanItem = ({ hidden, options, slot }: LayoutItem): LayoutItem => {
  const clean: LayoutItem = {};
  if (hidden !== undefined) {
    clean.hidden = hidden;
  }
  if (options !== undefined) {
    clean.options = options;
  }
  if (slot !== undefined) {
    clean.slot = slot;
  }
  return clean;
};

/** A document without empty items or empty order lists (what is stored and compared). */
const normalized = (doc: LayoutDoc): LayoutDoc => {
  const items: LayoutDoc["items"] = {};
  for (const [id, item] of Object.entries(doc.items)) {
    const clean = cleanItem(item);
    if (Object.keys(clean).length > 0) {
      items[id] = clean;
    }
  }
  const order: LayoutDoc["order"] = {};
  for (const slot of SLOT_IDS) {
    const ids = doc.order[slot];
    if (ids !== undefined && ids.length > 0) {
      order[slot] = ids;
    }
  }
  return { items, order };
};

/** `doc` with no trace of section `id`: its item and its places in every pinned order. */
export const withoutSection = (doc: LayoutDoc, id: string): LayoutDoc => {
  const order: LayoutDoc["order"] = {};
  for (const slot of SLOT_IDS) {
    order[slot] = doc.order[slot]?.filter((other) => other !== id);
  }
  return normalized({
    items: Object.fromEntries(Object.entries(doc.items).filter(([key]) => key !== id)),
    order,
  });
};

const withItem = (doc: LayoutDoc, id: string, change: LayoutItem): LayoutDoc => ({
  ...doc,
  items: { ...doc.items, [id]: { ...doc.items[id], ...change } },
});

type Position = Extract<LayoutOp, { op: "move" }>;

/** A move (or a show with a place): the target slot's whole new sequence goes into `order`. */
const moveSection = (input: ApplyLayoutOpsInput, doc: LayoutDoc, op: Position): Step => {
  const { audience, layers, surface } = input;
  const arrangement = arrangeSections({
    ...input,
    layers: { ...layers, [audience]: doc },
    through: audience,
  });
  const placement = arrangement.sections.get(op.id);
  if (!placement) {
    return refused(`"${op.id}" isn't a section of ${SURFACE_NAMES[surface]}.`);
  }
  const { title } = placement.contribution;
  const declared = placement.contribution.default.slot;
  const target = op.slot ?? placement.slot;
  if (!slotsOf(surface).includes(target)) {
    return refused(`${SLOTS[target].title} isn't part of ${SURFACE_NAMES[surface]}.`);
  }
  if (!isAdditiveSlot(declared)) {
    return refused(
      `${title} is the ${SLOTS[declared].title.toLowerCase()}, which holds one section: hide or show it instead.`,
    );
  }
  if (!isAdditiveSlot(target)) {
    return refused(`${SLOTS[target].title} holds one section: nothing moves into it.`);
  }
  const sequence = placementsIn(arrangement, target)
    .filter((other) => other.placed && other.contribution.id !== op.id)
    .map((other) => other.contribution.id);
  const anchor = op.before ?? op.after;
  let at = sequence.length;
  if (anchor !== undefined) {
    const found = sequence.indexOf(anchor);
    if (found === -1) {
      const anchorTitle = arrangement.sections.get(anchor)?.contribution.title ?? `"${anchor}"`;
      return refused(
        `${anchorTitle} isn't in ${SLOTS[target].title}, so ${title} can't go next to it.`,
      );
    }
    at = op.before === undefined ? found + 1 : found;
  }
  sequence.splice(at, 0, op.id);
  const moved: LayoutDoc = { ...doc, order: { ...doc.order, [target]: sequence } };
  if (target === placement.slot) {
    return { doc: moved, ok: true };
  }
  return {
    doc: withItem(
      {
        ...moved,
        order: {
          ...moved.order,
          [placement.slot]: doc.order[placement.slot]?.filter((id) => id !== op.id),
        },
      },
      op.id,
      { slot: target },
    ),
    ok: true,
  };
};

const configureSection = (
  input: ApplyLayoutOpsInput,
  doc: LayoutDoc,
  op: Extract<LayoutOp, { op: "configure" }>,
  { plugin, title }: LayoutContributionInfo,
): Step => {
  if (plugin.origin === "workspace") {
    return refused(
      `${title} is a workspace plugin's: it takes no options. Change the plugin itself (plugins_update).`,
    );
  }
  if (JSON.stringify(op.options).length > MAX_SECTION_OPTIONS_CHARS) {
    return refused(
      `The options of ${title} are over ${MAX_SECTION_OPTIONS_CHARS.toLocaleString("en-US")} characters of JSON.`,
    );
  }
  const parsed = input.parseOptions(op.id, op.options);
  if (!parsed.ok) {
    return refused(`The options of ${title} don't fit: ${parsed.message}`);
  }
  return { doc: withItem(doc, op.id, { options: op.options }), ok: true };
};

/** The surface's sections, as an unknown id's message lists them: slot by slot, in default order. */
const sectionIdsOf = (contributions: readonly LayoutContributionInfo[]) =>
  contributions
    .toSorted(
      (a, b) =>
        SLOT_IDS.indexOf(a.default.slot) - SLOT_IDS.indexOf(b.default.slot) ||
        a.default.order - b.default.order ||
        a.rank - b.rank,
    )
    .map((contribution) => contribution.id);

const applyOp = (input: ApplyLayoutOpsInput, doc: LayoutDoc, op: LayoutOp): Step => {
  if (op.op === "reset") {
    // An id the layer names but no plugin declares any more is reset too: that clears an orphan.
    if (op.id === undefined) {
      return { doc: EMPTY_LAYOUT_DOC, ok: true };
    }
    if (
      doc.items[op.id] !== undefined ||
      SLOT_IDS.some((slot) => doc.order[slot]?.includes(op.id ?? ""))
    ) {
      return { doc: withoutSection(doc, op.id), ok: true };
    }
  }
  const contribution = input.contributions.find((candidate) => candidate.id === op.id);
  if (!contribution) {
    return refused(
      `"${op.id ?? ""}" isn't a section of ${SURFACE_NAMES[input.surface]}. Its sections: ${sectionIdsOf(input.contributions).join(", ") || "none"}.`,
    );
  }
  switch (op.op) {
    case "configure": {
      return configureSection(input, doc, op, contribution);
    }
    case "hide": {
      return { doc: withItem(doc, op.id, { hidden: true }), ok: true };
    }
    case "move": {
      return moveSection(input, doc, op);
    }
    case "reset": {
      return { doc: withoutSection(doc, contribution.id), ok: true };
    }
    case "show": {
      const shown = withItem(doc, op.id, { hidden: false });
      const placed = op.slot === undefined && op.before === undefined && op.after === undefined;
      return placed ? { doc: shown, ok: true } : moveSection(input, shown, { ...op, op: "move" });
    }
    default: {
      return op satisfies never;
    }
  }
};

/**
 * The layer's document with `ops` applied in order, normalized (no empty items or order lists),
 * or the first op that can't apply: its index and why, naming the op (`ops[2] (move): …`). Every
 * op's id must be a section declared for the surface (in any state); a reset may also name one the
 * layer still holds that no plugin declares any more.
 */
export const applyLayoutOps = (input: ApplyLayoutOpsInput): AppliedOps => {
  let doc = input.layers[input.audience];
  for (const [index, op] of input.ops.entries()) {
    const step = applyOp(input, doc, op);
    const next = step.ok ? normalized(step.doc) : null;
    const limits = next === null ? null : layoutDocSchema.safeParse(next);
    if (!step.ok || !limits?.success || next === null) {
      const message = step.ok
        ? (limits?.error?.issues[0]?.message ?? "The layout is too large.")
        : step.message;
      return { index, message: `ops[${index}] (${op.op}): ${message}`, ok: false };
    }
    doc = next;
  }
  return { doc, ok: true };
};

/** Where a show or move puts the section, as words. */
const placeText = (
  op: Position | Extract<LayoutOp, { op: "show" }>,
  titleOf: (id: string) => string,
) => {
  const parts = [
    op.slot === undefined ? null : `to ${SLOT_PHRASES[op.slot]}`,
    op.after === undefined ? null : `after ${titleOf(op.after)}`,
    op.before === undefined ? null : `before ${titleOf(op.before)}`,
  ].filter((part) => part !== null);
  return parts.join(", ");
};

/** One op as a line: "Hide Related records", "Move Activity to the sidebar, after Fields". */
export const describeLayoutOp = (op: LayoutOp, titleOf: (id: string) => string): string => {
  switch (op.op) {
    case "configure": {
      return `Configure ${titleOf(op.id)}`;
    }
    case "hide": {
      return `Hide ${titleOf(op.id)}`;
    }
    case "move": {
      const place = placeText(op, titleOf);
      return `Move ${titleOf(op.id)} ${place || "to the end"}`;
    }
    case "reset": {
      return op.id === undefined ? "Reset the whole layout" : `Reset ${titleOf(op.id)}`;
    }
    case "show": {
      const place = placeText(op, titleOf);
      return place ? `Show ${titleOf(op.id)} ${place}` : `Show ${titleOf(op.id)}`;
    }
    default: {
      return op satisfies never;
    }
  }
};
