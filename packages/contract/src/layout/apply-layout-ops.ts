import type { Audience } from "../layer/layer-schema.ts";
import { PLACE_IDS, PLACES } from "../plugin/places.ts";
import { BASE_THEME } from "../theme/resolve-theme.ts";
import type {
  LayoutContributionSummary,
  LayoutDoc,
  LayoutItem,
  LayoutOp,
} from "./layout-schema.ts";
import {
  compactItem,
  EMPTY_LAYOUT_DOC,
  layoutDocSchema,
  MAX_SECTION_OPTIONS_CHARS,
  placesSection,
} from "./layout-schema.ts";
import type { ResolveLayoutInput } from "./resolve-layout.ts";
import { arrangeSections, moveRefusal, placementsIn, SURFACE_NAMES } from "./resolve-layout.ts";

export interface ApplyLayoutOpsInput extends Omit<ResolveLayoutInput, "through"> {
  audience: Audience;
  ops: readonly LayoutOp[];
}

export type AppliedOps = { doc: LayoutDoc; ok: true } | { message: string; ok: false };

const refused = (message: string) => ({ message, ok: false }) satisfies AppliedOps;

const normalized = (doc: LayoutDoc) => {
  const items: LayoutDoc["items"] = {};

  for (const [id, item] of Object.entries(doc.items)) {
    const clean = compactItem(item);

    if (Object.keys(clean).length > 0) {
      items[id] = clean;
    }
  }

  const order: LayoutDoc["order"] = {};

  for (const place of PLACE_IDS) {
    const ids = doc.order[place];

    if (ids !== undefined && ids.length > 0) {
      order[place] = ids;
    }
  }

  return {
    items,
    order,
    ...(doc.frame !== undefined && { frame: doc.frame }),
    ...(doc.theme !== undefined && { theme: doc.theme }),
  };
};

const withoutSection = (doc: LayoutDoc, id: string) => {
  const order: LayoutDoc["order"] = {};

  for (const place of PLACE_IDS) {
    order[place] = doc.order[place]?.filter((other) => other !== id);
  }

  return normalized({
    items: Object.fromEntries(Object.entries(doc.items).filter(([key]) => key !== id)),
    frame: doc.frame,
    order,
    theme: doc.theme,
  });
};

const withItem = (doc: LayoutDoc, id: string, change: LayoutItem) => ({
  ...doc,
  items: { ...doc.items, [id]: { ...doc.items[id], ...change } },
});

type Position = Extract<LayoutOp, { op: "move" }>;

const moveSection = (input: ApplyLayoutOpsInput, doc: LayoutDoc, op: Position) => {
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
  const target = op.place ?? placement.place;
  const refusal = moveRefusal(placement.contribution, target, surface);

  if (refusal !== null) {
    return refused(refusal);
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
        `${anchorTitle} isn't in ${PLACES[target].title}, so ${title} can't go next to it.`,
      );
    }

    at = op.before === undefined ? found + 1 : found;
  }

  sequence.splice(at, 0, op.id);
  const moved: LayoutDoc = { ...doc, order: { ...doc.order, [target]: sequence } };

  if (target === placement.place) {
    return { doc: moved, ok: true } satisfies AppliedOps;
  }

  return {
    doc: withItem(
      {
        ...moved,
        order: {
          ...moved.order,
          [placement.place]: doc.order[placement.place]?.filter((id) => id !== op.id),
        },
      },
      op.id,
      { place: target },
    ),
    ok: true,
  } satisfies AppliedOps;
};

const configureSection = (
  input: ApplyLayoutOpsInput,
  doc: LayoutDoc,
  op: Extract<LayoutOp, { op: "configure" }>,
  { plugin, title }: LayoutContributionSummary,
) => {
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

  return { doc: withItem(doc, op.id, { options: op.options }), ok: true } satisfies AppliedOps;
};

const sectionIdsOf = (contributions: readonly LayoutContributionSummary[]) =>
  contributions
    .toSorted(
      (a, b) =>
        PLACE_IDS.indexOf(a.default.place) - PLACE_IDS.indexOf(b.default.place) ||
        a.default.order - b.default.order ||
        a.rank - b.rank,
    )
    .map((contribution) => contribution.id);

const pickTheme = (
  input: ApplyLayoutOpsInput,
  doc: LayoutDoc,
  op: Extract<LayoutOp, { op: "theme" }>,
) => {
  if (input.surface !== "shell") {
    return refused(
      `A theme is the whole app's: pick it on the shell, not ${SURFACE_NAMES[input.surface]}.`,
    );
  }

  const offered = [
    BASE_THEME,
    ...(input.themes ?? []).filter((theme) => theme.id !== BASE_THEME.id),
  ];

  return offered.some((candidate) => candidate.id === op.id)
    ? ({ doc: { ...doc, theme: op.id }, ok: true } satisfies AppliedOps)
    : refused(
        `"${op.id}" isn't a theme here. The themes: ${offered.map((candidate) => candidate.id).join(", ")}.`,
      );
};

const pickFrame = (
  input: ApplyLayoutOpsInput,
  doc: LayoutDoc,
  op: Extract<LayoutOp, { op: "frame" }>,
) =>
  input.surface === "shell"
    ? ({ doc: { ...doc, frame: op.frame }, ok: true } satisfies AppliedOps)
    : refused(
        `A frame is the whole app's: pick it on the shell, not ${SURFACE_NAMES[input.surface]}.`,
      );

const withoutPick = (doc: LayoutDoc, id: string) => {
  if (doc.theme === id) {
    const { theme: _dropped, ...rest } = doc;

    return rest;
  }

  return null;
};

const applyOp = (input: ApplyLayoutOpsInput, doc: LayoutDoc, op: LayoutOp) => {
  if (op.op === "theme") {
    return pickTheme(input, doc, op);
  }

  if (op.op === "frame") {
    return pickFrame(input, doc, op);
  }

  if (op.op === "reset") {
    if (op.id === undefined) {
      return {
        doc: { ...EMPTY_LAYOUT_DOC, ...(doc.frame !== undefined && { frame: doc.frame }) },
        ok: true,
      } satisfies AppliedOps;
    }

    const unpicked = withoutPick(doc, op.id);

    if (unpicked !== null) {
      return { doc: unpicked, ok: true } satisfies AppliedOps;
    }

    if (
      doc.items[op.id] !== undefined ||
      PLACE_IDS.some((place) => doc.order[place]?.includes(op.id ?? "") === true)
    ) {
      return { doc: withoutSection(doc, op.id), ok: true } satisfies AppliedOps;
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
      return { doc: withItem(doc, op.id, { hidden: true }), ok: true } satisfies AppliedOps;
    }

    case "move": {
      return moveSection(input, doc, op);
    }

    case "reset": {
      return { doc: withoutSection(doc, contribution.id), ok: true } satisfies AppliedOps;
    }

    case "show": {
      const shown = withItem(doc, op.id, { hidden: false });

      return (
        placesSection(op)
          ? moveSection(input, shown, { ...op, op: "move" })
          : { doc: shown, ok: true }
      ) satisfies AppliedOps;
    }

    default: {
      return op satisfies never;
    }
  }
};

export const applyLayoutOps = (input: ApplyLayoutOpsInput) => {
  let doc = input.layers[input.audience];

  for (const [index, op] of input.ops.entries()) {
    const fail = (message: string) => refused(`ops[${index}] (${op.op}): ${message}`);
    const step = applyOp(input, doc, op);

    if (!step.ok) {
      return fail(step.message);
    }

    const limits = layoutDocSchema.safeParse(normalized(step.doc));

    if (!limits.success) {
      return fail(limits.error.issues[0]?.message ?? "The layout is too large.");
    }

    doc = limits.data;
  }

  return { doc, ok: true } satisfies AppliedOps;
};
