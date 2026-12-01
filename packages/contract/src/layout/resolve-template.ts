import type { Audience } from "../layer/layer-schema.ts";
import { AUDIENCES } from "../layer/layer-schema.ts";
import type {
  LayoutDiagnostic,
  LayoutDoc,
  ResolvedTemplate,
  TemplateSummary,
} from "./layout-schema.ts";

/** The template every workspace wears until a layer picks another. */
export const DEFAULT_TEMPLATE_ID = "ws-query/template";

export const layersThrough = (through: Audience | undefined) =>
  through === undefined ? AUDIENCES : AUDIENCES.slice(0, AUDIENCES.indexOf(through) + 1);

/**
 * The nearer layer's pick wins, among the layers `through` reads; a pick no template answers to any
 * longer falls through, reported.
 */
export const resolveTemplate = ({
  picks,
  templates = [],
  through,
}: {
  picks: Readonly<Record<Audience, LayoutDoc>>;
  templates?: readonly TemplateSummary[];
  through?: Audience;
}) => {
  const diagnostics: LayoutDiagnostic[] = [];
  const byId = new Map(templates.map((template) => [template.id, template]));

  for (const layer of layersThrough(through).toReversed()) {
    const id = picks[layer].template;
    const picked = id === undefined ? undefined : byId.get(id);

    if (picked !== undefined) {
      return { diagnostics, template: { ...picked, setBy: layer } satisfies ResolvedTemplate };
    }

    if (id !== undefined) {
      diagnostics.push({
        code: "UNKNOWN_TEMPLATE",
        id,
        layer,
        message: `No template ${id} any longer: its plugin is gone.`,
      });
    }
  }

  const fallback = byId.get(DEFAULT_TEMPLATE_ID);

  return {
    diagnostics,
    template:
      fallback === undefined
        ? null
        : ({ ...fallback, setBy: "default" } satisfies ResolvedTemplate),
  };
};
