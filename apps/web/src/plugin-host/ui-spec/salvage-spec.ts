import type { UiNode } from "@repo/contract/plugin/ui-spec";
import { uiNodeSchema, uiSpecSchema } from "@repo/contract/plugin/ui-spec";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";

/** What stands where a stored node is one this version can't draw. */
export const UNDRAWABLE_NODE: UiNode = {
  text: "This part can't be shown. Reload to see it, or ask the copilot to fix the panel.",
  tone: "muted",
  type: "text",
};

const salvageNode = (value: JsonValue) => {
  const parsed = uiNodeSchema.safeParse(value);

  if (parsed.success) {
    return parsed.data;
  }

  const node = jsonObjectSchema.safeParse(value).data;

  if (node === undefined) {
    return UNDRAWABLE_NODE;
  }

  const { aside, children, tabs } = node;

  const rebuilt = uiNodeSchema.safeParse({
    ...node,
    ...(Array.isArray(aside) && { aside: aside.map(salvageNode) }),
    ...(Array.isArray(children) && { children: children.map(salvageNode) }),
    ...(Array.isArray(tabs) && { tabs: tabs.map(salvageTab) }),
  });

  return rebuilt.success ? rebuilt.data : UNDRAWABLE_NODE;
};

const salvageTab: (value: JsonValue) => JsonValue = (value) => {
  const tab = jsonObjectSchema.safeParse(value).data;

  return tab?.content === undefined ? value : { ...tab, content: salvageNode(tab.content) };
};

/**
 * A stored spec as this version can draw it: as stored when it parses, else with each node it
 * can't draw replaced by `UNDRAWABLE_NODE`, and without its data when that doesn't parse (a node
 * showing a binding then shows none). Null when not even that parses: nothing of it can show.
 */
export const salvageSpec = (value: JsonValue) => {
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
