import type { z } from "zod";
import type { IconName } from "../icon";

/** What a kind's sources do differently: one flag per behaviour a shipped kind varies [R1]. */
export interface DataSourceCapabilities {
  /**
   * dataembed owns the source's tables: objects and fields become tables and columns (DDL in a
   * schema of our own database). Otherwise its tables are imported, fields added in dataembed live
   * in the overlay, and no DDL ever runs against it.
   */
  ddl: boolean;
}

export interface DataSourceKindDeclaration<Id extends string = string> {
  capabilities: DataSourceCapabilities;
  /** How people connect one: its credentials, sealed in data_source.secrets. Null: dataembed makes it. */
  connect: { credentials: z.ZodObject } | null;
  /** The kind's settings with `kind` (its discriminator); without `kind`, what data_source.connection stores. Never a secret. */
  connection: z.ZodObject;
  /** One sentence, shown on the source's page and to agents. */
  description: string;
  icon: IconName;
  id: Id;
  title: string;
}

export const defineDataSourceKind = <const K extends DataSourceKindDeclaration>(kind: K): K => kind;
