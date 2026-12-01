import type { Audience, LayerSource } from "../layer/layer-schema.ts";
import type { LayoutSurface, PlaceId } from "../plugin/places.ts";
import { isAdditivePlace, PLACES, placesOf } from "../plugin/places.ts";
import { resolveTheme } from "../theme/resolve-theme.ts";
import type { ThemeSummary } from "../theme/theme-schema.ts";
import type { JsonObject } from "../value/value-schema.ts";
import type {
  LayoutContributionSummary,
  LayoutDiagnostic,
  LayoutDiagnosticCode,
  LayoutDoc,
  LayoutItem,
  ResolvedTemplate,
  TemplateSummary,
} from "./layout-schema.ts";
import { layersThrough, resolveTemplate } from "./resolve-template.ts";

export type OptionsParser = (
  id: string,
  options?: JsonObject,
) => { ok: true; options: JsonObject } | { message: string; ok: false };

export interface ResolveLayoutInput {
  contributions: readonly LayoutContributionSummary[];
  layers: Readonly<Record<Audience, LayoutDoc>>;
  parseOptions: OptionsParser;
  /** The template the home page follows, as the shell resolves it; the shell resolves its own. */
  template?: ResolvedTemplate | null;
  templates?: readonly TemplateSummary[];
  surface: LayoutSurface;
  themes?: readonly ThemeSummary[];
  through?: Audience;
}

interface Placement {
  contribution: LayoutContributionSummary;
  hiddenBy: LayerSource | null;
  options: JsonObject;
  optionsFrom: LayerSource;
  placed: boolean;
  setBy: LayerSource;
  place: PlaceId;
}

export interface Arrangement {
  diagnostics: LayoutDiagnostic[];
  order: ReadonlyMap<PlaceId, readonly string[]>;
  sections: ReadonlyMap<string, Readonly<Placement>>;
}

export const UNPLACED_ORDER = 100;

export const SURFACE_NAMES: Record<LayoutSurface, string> = {
  home: "the home page",
  record: "the record page",
  shell: "the rail, the sidebars and the column beside the page",
};

const wornTemplate = (
  input: Pick<ResolveLayoutInput, "layers" | "template" | "templates" | "surface" | "through">,
) => {
  if (input.surface === "shell") {
    return resolveTemplate({
      picks: input.layers,
      templates: input.templates,
      through: input.through,
    });
  }

  return { diagnostics: [], template: input.surface === "home" ? (input.template ?? null) : null };
};

const defaultOrderOf = (contribution: LayoutContributionSummary) =>
  contribution.default.placed ? contribution.default.order : UNPLACED_ORDER;

export const byDefaultPlace = (a: LayoutContributionSummary, b: LayoutContributionSummary) =>
  defaultOrderOf(a) - defaultOrderOf(b) || a.rank - b.rank;

const STATE_DIAGNOSTICS = {
  not_applicable: "NOT_APPLICABLE",
  plugin_off: "PLUGIN_OFF",
} as const satisfies Record<string, LayoutDiagnosticCode>;

const stateMessage = (contribution: LayoutContributionSummary) =>
  contribution.state === "plugin_off"
    ? `${contribution.title} is from ${contribution.plugin.name}, which is off: it shows again once the plugin is on.`
    : `${contribution.title} doesn't apply here: this object has no field it shows.`;

export const moveRefusal = (section: LayoutContributionSummary, to: PlaceId, on: LayoutSurface) => {
  if (PLACES[to].surface !== on) {
    return `${PLACES[to].title} isn't part of ${SURFACE_NAMES[on]}.`;
  }

  if (!isAdditivePlace(section.default.place)) {
    return `${section.title} is the ${PLACES[section.default.place].title.toLowerCase()}, which holds one section: hide or show it instead.`;
  }

  return isAdditivePlace(to)
    ? null
    : `${PLACES[to].title} holds one section: nothing moves into it.`;
};

const arranger = (input: ResolveLayoutInput) => {
  const { contributions, parseOptions, surface } = input;
  const places = placesOf(surface);
  const sections = new Map<string, Placement>();
  const order = new Map<PlaceId, string[]>(places.map((place) => [place, []]));

  for (const contribution of contributions.toSorted(byDefaultPlace)) {
    const parsed = parseOptions(contribution.id);
    sections.set(contribution.id, {
      contribution,
      hiddenBy: null,
      options: parsed.ok ? parsed.options : {},
      optionsFrom: "default",
      placed: contribution.default.placed,
      setBy: "default",
      place: contribution.default.place,
    });
    order.get(contribution.default.place)?.push(contribution.id);
  }

  const diagnostics: LayoutDiagnostic[] = [];
  const reported = new Set<string>();

  const report = (layer: LayerSource, code: LayoutDiagnosticCode, id: string, message: string) => {
    const key = `${layer}\0${code}\0${id}`;

    if (!reported.has(key)) {
      reported.add(key);
      diagnostics.push({ code, id, layer, message });
    }
  };

  const referenced = (layer: LayerSource, id: string) => {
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

  const applyPlace = (layer: LayerSource, placement: Placement, place: PlaceId) => {
    if (place === placement.place) {
      return;
    }

    const { id, title } = placement.contribution;

    if (moveRefusal(placement.contribution, place, surface) !== null) {
      report(
        layer,
        "WRONG_PLACE",
        id,
        `${title} can't be in ${PLACES[place].title} here (ignored).`,
      );

      return;
    }

    order.set(
      placement.place,
      (order.get(placement.place) ?? []).filter((other) => other !== id),
    );
    order.get(place)?.push(id);
    placement.place = place;
  };

  const applyOptions = (layer: LayerSource, placement: Placement, options: JsonObject) => {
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

  const applyItem = (layer: LayerSource, id: string, item: LayoutItem) => {
    const placement = referenced(layer, id);

    if (!placement) {
      return;
    }

    placement.setBy = layer;

    if (item.place !== undefined) {
      applyPlace(layer, placement, item.place);
    }

    if (item.hidden !== undefined) {
      placement.hiddenBy = item.hidden ? layer : null;
      placement.placed ||= !item.hidden;
    }

    if (item.options !== undefined) {
      applyOptions(layer, placement, item.options);
    }
  };

  const applyOrder = (layer: LayerSource, place: PlaceId, pinned: readonly string[]) => {
    const current = order.get(place) ?? [];

    const first = [...new Set(pinned)].filter(
      (id) => referenced(layer, id) !== null && current.includes(id),
    );

    for (const id of first) {
      const placement = sections.get(id);

      if (placement) {
        placement.setBy = layer;
      }
    }

    order.set(place, [...first, ...current.filter((id) => !first.includes(id))]);
  };

  const applyLayer = (layer: LayerSource, doc: Pick<LayoutDoc, "items" | "order">) => {
    for (const [id, item] of Object.entries(doc.items)) {
      applyItem(layer, id, item);
    }

    for (const place of places) {
      const pinned = doc.order[place];

      if (pinned !== undefined) {
        applyOrder(layer, place, pinned);
      }
    }
  };

  return { applyLayer, arrangement: () => ({ diagnostics, order, sections }) };
};

export const arrangeSections = (input: ResolveLayoutInput) => {
  const { applyLayer, arrangement } = arranger(input);
  const { template } = wornTemplate(input);

  if (template !== null && input.surface !== "record") {
    applyLayer("default", template.layouts[input.surface]);
  }

  for (const layer of layersThrough(input.through)) {
    applyLayer(layer, input.layers[layer]);
  }

  return arrangement();
};

const isShown = (placement: Readonly<Placement>) =>
  placement.placed && placement.hiddenBy === null && placement.contribution.state === "available";

export const placementsIn = (arrangement: Arrangement, place: PlaceId) =>
  (arrangement.order.get(place) ?? []).flatMap((id) => {
    const placement = arrangement.sections.get(id);

    return placement ? [placement] : [];
  });

const toResolvedSection = (placement: Readonly<Placement>) => ({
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

export const resolveLayout = (input: ResolveLayoutInput) => {
  const arrangement = arrangeSections(input);
  const placeIds = placesOf(input.surface);
  const worn = wornTemplate(input);
  const theme = resolveTheme({ ...input, template: worn.template });
  const shell = input.surface === "shell";

  return {
    diagnostics: [
      ...arrangement.diagnostics,
      ...(shell ? worn.diagnostics : []),
      ...theme.diagnostics,
    ],
    template: worn.template,
    templates: shell ? [...(input.templates ?? [])] : [],
    theme: theme.theme,
    themes: shell ? [...(input.themes ?? [])] : [],
    offered: placeIds.flatMap((place) =>
      placementsIn(arrangement, place)
        .filter(
          (placement) => !placement.placed && placement.contribution.state !== "not_applicable",
        )
        .map((placement) => placement.contribution.id),
    ),
    places: placeIds.map((place) => {
      const placed = placementsIn(arrangement, place).filter((placement) => placement.placed);

      return {
        occupant: isAdditivePlace(place) ? null : (placed.find(isShown)?.contribution.id ?? null),
        sections: placed.map(toResolvedSection),
        place,
      };
    }),
  };
};
