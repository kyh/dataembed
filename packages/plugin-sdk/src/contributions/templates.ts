/**
 * Templates: objects, fields, views and sample rows a new workspace starts with. The manifest
 * declares what the plugin card shows; the server entry binds the body (`api.templates.bind`), so
 * sample rows never ship to a browser (O32).
 */
import type { z } from "zod";

import type { AttributeConfigInput, CoreAttributeType } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import type { viewSharedConfigSchema } from "@repo/contract/crm/view-schema";
import type { IconName } from "@repo/contract/icon";

/** Declared in the (client-safe) manifest. */
export interface TemplateContribution {
  description: string;
  id: string;
  /** Its objects' slugs, in creation order. */
  objects: readonly string[];
  title: string;
}

/** Bound by the server entry: `api.templates.bind(id, binding)`; its objects' slugs equal the declared list, in order. */
export interface TemplateServerBinding {
  objects: readonly TemplateObject[];
}

export interface TemplateObject {
  description: string;
  fields: readonly TemplateField[];
  icon: IconName;
  labelPlural: string;
  labelSingular: string;
  rows?: readonly TemplateRow[];
  /** Its slug: other objects' references and rows name it by this. */
  slug: string;
  /** Views besides the "All <plural>" table every object starts with. */
  views?: readonly TemplateView[];
}

export type TemplateField =
  | {
      config?: Pick<AttributeConfigInput, "currency" | "max" | "options">;
      description?: string;
      isLabel?: true;
      label: string;
      slug: string;
      type: Exclude<CoreAttributeType, "record_reference">;
    }
  | {
      description?: string;
      label: string;
      references: string;
      slug: string;
      type: "record_reference";
    };

export interface TemplateView {
  config?: z.input<typeof viewSharedConfigSchema>;
  name: string;
  options?: JsonObject;
  type: string;
}

export interface TemplateRow {
  /** Days from the day the workspace is made, by date field slug. */
  dates?: Readonly<Record<string, number>>;
  key?: string;
  /** By reference field slug: the `key` of a row of the object it points at. */
  refs?: Readonly<Record<string, string>>;
  values: Readonly<Record<string, JsonValue>>;
}
