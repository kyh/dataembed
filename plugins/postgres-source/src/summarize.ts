import type { DataSource } from "@repo/contract/data-source/data-source-schema";

export const summarize = (source: DataSource) => {
  const settings = source.connection;
  const through = source.bridge === null ? "" : ` via ${source.bridge.name}`;

  return settings
    ? `${settings.username}@${settings.host}:${settings.port}/${settings.database}${through}`
    : null;
};
