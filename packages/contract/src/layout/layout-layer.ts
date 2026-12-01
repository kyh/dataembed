import type { LayerEntries, LayerValues } from "../layer/layer-schema.ts";
import { keyedPath, keyOf } from "../layer/layers.ts";
import type { PlaceId } from "../plugin/places.ts";
import { placeIdSchema } from "../plugin/places.ts";
import type { JsonValue } from "../value/value-schema.ts";
import { isText } from "../value/value-schema.ts";
import type { LayoutDoc } from "./layout-schema.ts";
import { compactItem, layoutDocSchema } from "./layout-schema.ts";

export const sectionPath = (sectionId: string) => keyedPath("section", sectionId);
export const orderPath = (place: PlaceId) => keyedPath("order", place);
const PICKS = ["template", "theme"] as const;

const isPick = (path: string) => PICKS.some((pick) => pick === path);

const {
  items: itemsSchema,
  order: orderSchema,
  template: templateSchema,
  theme: themeSchema,
} = layoutDocSchema.shape;

export const layoutValuesOf = (doc: LayoutDoc) => {
  const values: [string, JsonValue][] = Object.entries(doc.items).map(([id, item]) => [
    sectionPath(id),
    compactItem(item),
  ]);

  for (const place of placeIdSchema.options) {
    const pinned = doc.order[place];

    if (pinned !== undefined) {
      values.push([orderPath(place), pinned]);
    }
  }

  for (const pick of PICKS) {
    const id = doc[pick];

    if (id !== undefined) {
      values.push([pick, id]);
    }
  }

  return Object.fromEntries(values);
};

/** A path whose key or value no longer parses is left out. */
export const layoutDocOf = (values: Readonly<LayerValues>) => {
  const doc: LayoutDoc = { items: {}, order: {} };

  for (const [path, value] of Object.entries(values)) {
    if (path === "theme") {
      doc.theme = themeSchema.safeParse(value).data;
      continue;
    }

    if (path === "template") {
      doc.template = templateSchema.safeParse(value).data;
      continue;
    }

    const section = keyOf(path, "section");
    const place = keyOf(path, "order");

    if (section !== null) {
      const id = itemsSchema.keyType.safeParse(section);
      const item = itemsSchema.valueType.safeParse(value);

      if (id.success && item.success) {
        doc.items[id.data] = item.data;
      }
    } else if (place !== null) {
      const id = placeIdSchema.safeParse(place);
      const pinned = orderSchema.valueType.safeParse(value);

      if (id.success && pinned.success) {
        doc.order[id.data] = pinned.data;
      }
    }
  }

  return doc;
};

/** A pinned order that names one of them is promoted whole; a template's or theme's id promotes its pick. */
export const promotablePaths = (me: LayerEntries, sectionIds: readonly string[]) => {
  const ids = new Set(sectionIds);

  return Object.entries(me)
    .filter(([path, { value }]) => {
      if (isPick(path)) {
        return isText(value) && ids.has(value);
      }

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
