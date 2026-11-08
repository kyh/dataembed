/**
 * A layout layer's document (`LayoutDoc`) as layer fields (`../layer/layer-schema`) and back:
 * `section:<sectionId>` holds a section's item, `order:<slotId>` a slot's pinned order. Resolving
 * a layout still runs on documents (`resolveLayout`, `applyLayoutOps`); the me document it takes
 * is `layoutDocOf(valuesOf(liveMine(layers)))`.
 */
import type { JsonObject, JsonValue } from "../crm/value-schema";
import { isText } from "../crm/value-schema";
import type { LayerFields, LayerValues } from "../layer/layer-schema";
import { keyedPath, keyOf } from "../layer/layers";
import type { SlotId } from "../plugin/slots";
import { slotIdSchema } from "../plugin/slots";
import type { LayoutDoc, LayoutItem } from "./layout-schema";
import { layoutDocSchema } from "./layout-schema";

export const sectionPath = (sectionId: string) => keyedPath("section", sectionId);
export const orderPath = (slot: SlotId) => keyedPath("order", slot);

const { items: itemsSchema, order: orderSchema } = layoutDocSchema.shape;

const itemValueOf = ({ hidden, options, slot }: LayoutItem): JsonObject => ({
  ...(hidden !== undefined && { hidden }),
  ...(options !== undefined && { options }),
  ...(slot !== undefined && { slot }),
});

export const layoutFieldsOf = (doc: LayoutDoc): LayerValues => {
  const fields: [string, JsonValue][] = Object.entries(doc.items).map(([id, item]) => [
    sectionPath(id),
    itemValueOf(item),
  ]);
  for (const slot of slotIdSchema.options) {
    const pinned = doc.order[slot];
    if (pinned !== undefined) {
      fields.push([orderPath(slot), pinned]);
    }
  }
  return Object.fromEntries(fields);
};

/** A layer's document from its fields; a field whose key or value no longer parses is left out. */
export const layoutDocOf = (fields: Readonly<LayerValues>): LayoutDoc => {
  const doc: LayoutDoc = { items: {}, order: {} };
  for (const [path, value] of Object.entries(fields)) {
    const section = keyOf(path, "section");
    const slot = keyOf(path, "order");
    if (section !== null) {
      const id = itemsSchema.keyType.safeParse(section);
      const item = itemsSchema.valueType.safeParse(value);
      if (id.success && item.success) {
        doc.items[id.data] = item.data;
      }
    } else if (slot !== null) {
      const id = slotIdSchema.safeParse(slot);
      const pinned = orderSchema.valueType.safeParse(value);
      if (id.success && pinned.success) {
        doc.order[id.data] = pinned.data;
      }
    }
  }
  return doc;
};

/**
 * The Just-me paths that "Save for everyone" of `sectionIds` promotes: their items, and every
 * pinned order that names one of them (an order is promoted whole).
 */
export const promotablePaths = (me: LayerFields, sectionIds: readonly string[]): string[] => {
  const ids = new Set(sectionIds);
  return Object.entries(me)
    .filter(([path, { value }]) => {
      const section = keyOf(path, "section");
      if (section !== null) {
        return ids.has(section);
      }
      return (
        keyOf(path, "order") !== null &&
        Array.isArray(value) &&
        value.some((id) => isText(id) && ids.has(id))
      );
    })
    .map(([path]) => path)
    .toSorted();
};
