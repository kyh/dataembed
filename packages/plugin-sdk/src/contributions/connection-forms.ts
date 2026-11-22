import type { ComponentType } from "react";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";

import type { ContributionBase } from "./base";

export type ConnectionFormContribution = ContributionBase;

export interface ConnectionFormProps {
  /** Closes the form unsaved, as when it hands off to the copilot, which the dialog would cover. */
  onClose: () => void;
  /** Once the save has refreshed the reads it changed (its mutation's `onSettled`). */
  onSaved: (saved: { created: boolean; dataSource: DataSource }) => void;
  /** The stored source to edit; null to connect a new one. */
  source: DataSource | null;
  /**
   * A connection string to read into the fields as a new source's form opens: one a
   * `postgres://` link brought to the Mac app. Null when there is none.
   */
  pasted: string | null;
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
