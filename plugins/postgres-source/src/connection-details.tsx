import type { ReactNode } from "react";

import type { PostgresSslMode } from "@repo/contract/data-source/postgres-connection";
import type { ConnectionDetailsProps } from "@repo/plugin-sdk/contributions/connection-forms";

import { postgresSettingsOf } from "./connection-draft";

const ENCRYPTION_LABELS: Record<PostgresSslMode, string> = {
  disable: "Off",
  "verify-full": "Verify",
};

const Detail = ({ children, label }: { children: ReactNode; label: string }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="truncate text-sm">{children}</dd>
  </div>
);

/**
 * Where a connected database lives and how dataembed signs in to it, for those the server shows
 * it to (who may manage credentials). The password and the CA's certificate are never shown.
 */
export const ConnectionDetails = ({ source }: ConnectionDetailsProps) => {
  const settings = postgresSettingsOf(source);
  return settings ? (
    <dl className="grid grid-cols-2 gap-4 rounded-lg border p-4 sm:grid-cols-3">
      <Detail label="Host">
        <span className="font-mono">
          {settings.host}:{settings.port}
        </span>
      </Detail>
      <Detail label="Database">
        <span className="font-mono">{settings.database}</span>
      </Detail>
      <Detail label="User">
        <span className="font-mono">{settings.username}</span>
      </Detail>
      <Detail label="Password">{source.secretsSet ? "Set (encrypted)" : "Not set"}</Detail>
      <Detail label="Encryption">{ENCRYPTION_LABELS[settings.sslMode]}</Detail>
      <Detail label="CA">{settings.ca === null ? "System CAs" : "Custom CA"}</Detail>
    </dl>
  ) : null;
};
