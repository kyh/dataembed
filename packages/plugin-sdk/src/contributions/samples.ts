/**
 * Sample databases: a schema dataembed builds for a workspace that has no database of its own
 * (`dataSources.createSample`), and rebuilds every day. The manifest declares what the plugin card
 * shows; the server entry binds the body (`api.samples.bind`): the SQL that builds it and how its
 * tables first look, so the SQL never ships to a browser.
 */
import type { z } from "zod";

import type { SelectOption } from "@repo/contract/crm/attribute-schema";
import type { viewSharedConfigSchema } from "@repo/contract/crm/view-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { IconName } from "@repo/contract/icon";

import type { ContributionBase } from "./base";

/** Declared in the (client-safe) manifest. */
export interface SampleContribution extends ContributionBase {
  description: string;
  /** The tables its SQL creates, in the order the sidebar lists them. */
  tables: readonly string[];
}

/**
 * How a column's values show, where its Postgres type alone says less: text that is long, a link,
 * an address or a number; a number that is money (in US dollars); a `CHECK … IN` list's values
 * with the labels and colours people read.
 */
export type SampleFieldDisplay =
  | { type: "currency" | "email" | "long_text" | "phone" | "url" }
  | { options: readonly SelectOption[]; type: "select" };

/** A view the sample starts with, besides the "All <plural>" table every table gets. */
export interface SampleView {
  config?: z.input<typeof viewSharedConfigSchema>;
  name: string;
  /** Its type's options; attribute options name a column. */
  options?: JsonObject;
  table: string;
  type: string;
}

/** Bound by the server entry: `api.samples.bind(id, binding)`. */
export interface SampleServerBinding {
  /**
   * Statements that build the sample in an empty schema (on its search path, unqualified): the
   * declared tables with their rows. Ids are literals and dates relative to `current_date`, so a
   * rebuild brings back the same records, as fresh.
   */
  sql: string;
  /** By `table.column`. */
  fields?: Readonly<Record<string, SampleFieldDisplay>>;
  /** By table. */
  objects?: Readonly<Record<string, { icon: IconName }>>;
  views?: readonly SampleView[];
}
