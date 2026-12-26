import type { JsonObject } from "@repo/contract/value/value-schema";

import type { ContributionBase } from "./base.ts";

export interface DemoContribution extends ContributionBase {
  /** The tables its SQL creates. */
  tables: readonly string[];
}

/** Bound on the server only, so the SQL never ships to a browser. */
export interface DemoServerBinding {
  /**
   * Builds the declared tables, unqualified, in an empty schema on the search path. Real, public
   * records with literal ids and dates, so every build is the same; its plugin says how they refresh.
   */
  sql: string;
  /**
   * Its template, as a person would import it: a workspace document written over slots, and the
   * demo's tables and columns for them (`deal` to `deals`, `deal.amount` to `amount`). Installed
   * for everyone when the demo is built.
   */
  template: { bindings: Readonly<Record<string, string>>; document: JsonObject };
}
