import type { TestConnectionResult } from "@repo/contract/data-source/data-source-schema";
import { useMayCallOnceKnown } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { CodeSnippet } from "@repo/ui/components/code-snippet";
import { CircleCheckIcon, CircleXIcon, SparklesIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ERROR_TITLES } from "./failure-question.ts";

export const Warning = ({ children }: { children: ReactNode }) => (
  <p className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
    <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
    <span>{children}</span>
  </p>
);

const AskCopilot = ({ onAsk }: { onAsk: () => void }) =>
  useMayCallOnceKnown(["threads", "start"]) ? (
    <Button type="button" variant="outline" size="xs" className="shrink-0" onClick={onAsk}>
      <SparklesIcon data-icon="inline-start" />
      Ask the copilot
    </Button>
  ) : null;

export const TestResultPanel = ({
  onAsk,
  result,
  roleSql,
}: {
  /** Offered on a failure, to whoever may start a copilot thread. */
  onAsk: (failure: Extract<TestConnectionResult, { ok: false }>) => void;
  result: TestConnectionResult;
  /** Shown when the role could change the schema: the SQL that makes one that can't. */
  roleSql: string;
}) => (
  <output aria-live="polite" className="flex min-w-0 flex-col gap-2">
    {result.ok ? (
      <>
        <div className="flex gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div>
            <p className="font-medium">Connected</p>
            <p className="text-xs text-muted-foreground">{result.server}</p>
          </div>
        </div>
        {result.warnings.map((warning) => (
          <Warning key={warning.code}>{warning.message}</Warning>
        ))}
      </>
    ) : (
      <div className="flex gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
        <CircleXIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{ERROR_TITLES[result.kind]}</p>
          <p className="text-xs text-muted-foreground">{result.message}</p>
        </div>
        <AskCopilot
          onAsk={() => {
            onAsk(result);
          }}
        />
      </div>
    )}
    {!result.ok && result.kind === "ddl_rights" ? (
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="text-xs text-muted-foreground">
          Run this as the database&apos;s owner, then connect as <code>dataembed</code>:
        </p>
        <CodeSnippet
          code={roleSql}
          label="Copy the SQL for a dataembed role"
          className="max-h-48 overflow-y-auto"
        />
      </div>
    ) : null}
  </output>
);
