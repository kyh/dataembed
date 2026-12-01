import type { SelectOption } from "@repo/contract/field/field-schema";
import type { IconName } from "@repo/contract/icon";
import type { JsonObject } from "@repo/contract/value/value-schema";

import type { ContributionBase } from "./base.ts";

export interface SampleContribution extends ContributionBase {
  /** The tables its SQL creates, in the order the sidebar lists them. */
  tables: readonly string[];
}

/** Where the Postgres type says less: currency is US dollars; select labels a `CHECK … IN` list. */
export type SampleFieldDisplay =
  | { type: "currency" | "email" | "long_text" | "phone" | "url" }
  | { options: readonly SelectOption[]; type: "select" };

/** A view the sample starts with, besides the "All <plural>" table every table gets. */
interface SampleView {
  name: string;
  /** Its type's options; an option naming a field takes its column's name. */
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
  /**
   * A workspace plugin's manifest, saved for everyone when the sample is built: pages and panels
   * over its tables, which the workspace changes like any plugin of its own.
   */
  plugin?: JsonObject;
  views?: readonly SampleView[];
}
