import type { PostgresSslMode } from "@repo/contract/data-source/postgres-connection";
import type { DataSourceDetailsProps } from "@repo/plugin-sdk/contributions/data-source-types";
import type { ReactNode } from "react";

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

const PasswordState = ({ source }: DataSourceDetailsProps) => {
  if (source.bridge !== null) {
    return `On ${source.bridge.name}, never here`;
  }

  if (source.health.state === "credentials_unreadable") {
    return <span className="text-destructive">Can&apos;t be read: enter it again</span>;
  }

  return source.secretsSet ? "Set (encrypted)" : "Not set";
};

export const ConnectionDetails = ({ source }: DataSourceDetailsProps) => {
  const settings = source.connection;

  return settings ? (
    <dl className="grid grid-cols-2 gap-4 rounded-card border bg-fill-hover p-4 sm:grid-cols-3">
      <Detail label={source.bridge === null ? "Host" : `Host, as ${source.bridge.name} reaches it`}>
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
      <Detail label="Password">
        <PasswordState source={source} />
      </Detail>
      <Detail label="Encryption">{ENCRYPTION_LABELS[settings.sslMode]}</Detail>
      {settings.sslMode === "verify-full" ? (
        <Detail label="CA">{settings.ca === null ? "System CAs" : "Custom CA"}</Detail>
      ) : null}
    </dl>
  ) : null;
};
