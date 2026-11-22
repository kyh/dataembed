import type { JsonValue } from "../value/value-schema";
import { isText } from "../value/value-schema";
import type { LayerEntries, LayerValues } from "../layer/layer-schema";
import { keyedPath, keyOf } from "../layer/layers";
import type { SlotId } from "../plugin/slots";
import { slotIdSchema } from "../plugin/slots";
import type { LayoutDoc } from "./layout-schema";
import { compactItem, layoutDocSchema } from "./layout-schema";

export const sectionPath = (sectionId: string) => keyedPath("section", sectionId);
export const orderPath = (slot: SlotId) => keyedPath("order", slot);

const { items: itemsSchema, order: orderSchema } = layoutDocSchema.shape;

export const layoutValuesOf = (doc: LayoutDoc) => {
  const values: [string, JsonValue][] = Object.entries(doc.items).map(([id, item]) => [
    sectionPath(id),
    compactItem(item),
  ]);

  for (const slot of slotIdSchema.options) {
    const pinned = doc.order[slot];

    if (pinned !== undefined) {
      values.push([orderPath(slot), pinned]);
    }
  }

  return Object.fromEntries(values);
};

/** A path whose key or value no longer parses is left out. */
export const layoutDocOf = (values: Readonly<LayerValues>) => {
  const doc: LayoutDoc = { items: {}, order: {} };

  for (const [path, value] of Object.entries(values)) {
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

/** A pinned order that names one of them is promoted whole. */
export const promotablePaths = (me: LayerEntries, sectionIds: readonly string[]) => {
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
