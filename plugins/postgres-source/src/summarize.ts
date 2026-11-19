import type { DataSource } from "@repo/contract/data-source/data-source-schema";

export const summarize = (source: DataSource) => {
  const settings = source.connection;

  return settings
    ? `${settings.username}@${settings.host}:${settings.port}/${settings.database}`
    : null;
};
