/**
 * Connection forms: the UI people connect a Postgres database with and see where one connects.
 * The manifest declares one; the app binds its components.
 */
import type { ComponentType } from "react";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";

import type { ContributionBase } from "./base";

/** Declared in the (client-safe) manifest. */
export interface ConnectionFormContribution extends ContributionBase {
  description: string;
}

export interface ConnectionFormProps {
  onSaved: (saved: { created: boolean; dataSource: DataSource }) => void;
  /** The stored source to edit; null to connect a new one. */
  source: DataSource | null;
}

export interface ConnectionDetailsProps {
  source: DataSource;
}

export interface ConnectionFormAppBinding {
  ConnectionDetails: ComponentType<ConnectionDetailsProps>;
  ConnectionForm: ComponentType<ConnectionFormProps>;
  /** One line saying where the source is ("user@host:port/db"); null when the viewer can't see it. */
  summarize: (source: DataSource) => string | null;
}
