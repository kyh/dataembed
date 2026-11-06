/**
 * Data-source kinds: the contribution is the contract's `DataSourceKindDeclaration`
 * (`@repo/contract/data-source/kind`); a plugin declaring a kind people connect binds its UI here.
 */
import type { ComponentType } from "react";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";

export interface ConnectionFormProps {
  onSaved: (saved: { created: boolean; dataSource: DataSource }) => void;
  /** The stored source to edit; null to connect a new one. */
  source: DataSource | null;
}

export interface ConnectionDetailsProps {
  source: DataSource;
}

export interface DataSourceKindAppBinding {
  ConnectionDetails: ComponentType<ConnectionDetailsProps>;
  ConnectionForm: ComponentType<ConnectionFormProps>;
  /** One line saying where the source is ("user@host:port/db"); null when the viewer can't see it. */
  summarize: (source: DataSource) => string | null;
}
