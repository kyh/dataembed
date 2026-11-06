import type { DataSource } from "@repo/contract/data-source/data-source-schema";

import { postgresSettingsOf } from "./connection-draft";

/**
 * `user@host:port/database`, when the viewer is shown where the database is (the server leaves the
 * connection out for those who may not manage credentials).
 */
export const summarize = (source: DataSource): string | null => {
  const settings = postgresSettingsOf(source);
  return settings
    ? `${settings.username}@${settings.host}:${settings.port}/${settings.database}`
    : null;
};
