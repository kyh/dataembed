import type { JsonValue } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { UiNode, UiSpec } from "@repo/contract/plugin/ui-spec";
import { uiNodeSchema, uiSpecSchema } from "@repo/contract/plugin/ui-spec";

/** What stands where a stored node is one this version can't draw. */
export const UNDRAWABLE_NODE: UiNode = {
  text: "This part can't be shown. Reload to see it, or ask the copilot to fix the panel.",
  tone: "muted",
  type: "text",
};

/** A node as stored, its children salvaged one by one: a container keeps the ones that parse. */
const salvageNode = (value: JsonValue): UiNode => {
  const parsed = uiNodeSchema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }
  const node = jsonObjectSchema.safeParse(value).data;
  const children = node?.children;
  if (node !== undefined && Array.isArray(children)) {
    const rebuilt = uiNodeSchema.safeParse({ ...node, children: children.map(salvageNode) });
    if (rebuilt.success) {
      return rebuilt.data;
    }
  }
  return UNDRAWABLE_NODE;
};

/**
 * A stored spec as this version can draw it: as stored when it parses, else with each node it
 * can't draw replaced by `UNDRAWABLE_NODE`, and without its data when that doesn't parse (a node
 * showing a binding then shows none). Null when not even that parses: nothing of it can show.
 */
export const salvageSpec = (value: JsonValue): UiSpec | null => {
  const parsed = uiSpecSchema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }
  const spec = jsonObjectSchema.safeParse(value).data;
  if (spec?.root === undefined) {
    return null;
  }
  const root = salvageNode(spec.root);
  const salvaged = uiSpecSchema.safeParse({ ...spec, root });
  if (salvaged.success) {
    return salvaged.data;
  }
  const bare = uiSpecSchema.safeParse({ root });
  return bare.success ? bare.data : null;
};
