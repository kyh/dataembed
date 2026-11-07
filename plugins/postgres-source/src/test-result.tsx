import type { ReactNode } from "react";
import { CircleCheckIcon, CircleXIcon, TriangleAlertIcon } from "lucide-react";

import type {
  ConnectionErrorKind,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";

/** A caution about the connection: it works, but mind this. */
export const Warning = ({ children }: { children: ReactNode }) => (
  <p className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
    <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
    <span>{children}</span>
  </p>
);

const ERROR_TITLES: Record<ConnectionErrorKind, string> = {
  auth: "The user or password was rejected",
  blocked_host: "That connection isn't allowed",
  database_not_found: "No database by that name",
  permission: "The user lacks a permission it needs",
  timeout: "The server didn't answer in time",
  tls: "The encrypted connection failed",
  unknown: "Couldn't connect",
  unreachable: "Couldn't reach the server",
};

/**
 * What a connection test found: the server (and whether it only allows reads) on success, with
 * what to mind; a plain reason on failure. An `output`: a polite live region (role status).
 */
export const TestResultPanel = ({ result }: { result: TestConnectionResult }) => (
  <output aria-live="polite" className="flex flex-col gap-2">
    {result.ok ? (
      <>
        <div className="flex gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div>
            <p className="font-medium">Connected</p>
            <p className="text-xs text-muted-foreground">
              {result.server}
              {result.readOnly ? " · the server only allows reads" : ""}
            </p>
          </div>
        </div>
        {result.warnings.map((warning) => (
          <Warning key={warning.code}>{warning.message}</Warning>
        ))}
      </>
    ) : (
      <div className="flex gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
        <CircleXIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div>
          <p className="font-medium">{ERROR_TITLES[result.kind]}</p>
          <p className="text-xs text-muted-foreground">{result.message}</p>
        </div>
      </div>
    )}
  </output>
);
