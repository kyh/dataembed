import type { DataSource } from "@repo/contract/data-source/data-source-schema";

// Null when the server leaves the connection out: the viewer may not manage credentials, or the
// source is the sample, whose connection is dataembed's.
export const summarize = (source: DataSource): string | null => {
  const settings = source.connection;
  return settings
    ? `${settings.username}@${settings.host}:${settings.port}/${settings.database}`
    : null;
};
