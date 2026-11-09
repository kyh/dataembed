import type { z } from "zod";

import type { SelectOption } from "@repo/contract/crm/attribute-schema";
import type { viewSharedConfigSchema } from "@repo/contract/crm/view-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { IconName } from "@repo/contract/icon";

import type { ContributionBase } from "./base";

export interface SampleContribution extends ContributionBase {
  description: string;
  /** The tables its SQL creates, in the order the sidebar lists them. */
  tables: readonly string[];
}

/** Where the Postgres type says less: currency is US dollars; select labels a `CHECK … IN` list. */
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

/** Bound on the server only, so the SQL never ships to a browser. */
export interface SampleServerBinding {
  /**
   * Builds the declared tables, unqualified, in an empty schema on the search path. Literal ids and
   * dates relative to `current_date` give every build the same records, as fresh.
   */
  sql: string;
  /** By `table.column`. */
  fields?: Readonly<Record<string, SampleFieldDisplay>>;
  /** By table. */
  objects?: Readonly<Record<string, { icon: IconName }>>;
  views?: readonly SampleView[];
}
