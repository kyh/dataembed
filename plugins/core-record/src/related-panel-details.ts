import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { PluginHost } from "@repo/plugin-sdk/app";

/**
 * A related row's detail columns as text, as the record's own fields show them: the same on the
 * server and the first client render, then in the viewer's zone once `hydrated`.
 */
export const detailTexts = (
  format: PluginHost["fields"]["format"],
  details: readonly Attribute[],
  values: RecordRow["values"],
  hydrated: boolean,
) =>
  details.map((attribute) => ({
    id: attribute.id,
    text: format(attribute, values[attribute.id], { viewer: hydrated }),
  }));
