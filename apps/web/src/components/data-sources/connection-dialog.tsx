"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { FieldError } from "@repo/ui/components/field";
import { toast } from "@repo/ui/components/sonner";

import type {
  ConnectionInput,
  DataSource,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { client, inWorkspace, orpc } from "@/orpc/react";

import type { ConnectionDraft, ConnectionErrors } from "./connection-draft";
import {
  connectionOf,
  draftOfSource,
  EMPTY_CONNECTION,
  namedConnectionOf,
} from "./connection-draft";
import { ConnectionFields, TestResultPanel } from "./connection-form";
import { refreshDataSources } from "./refresh-data-sources";

interface ConnectionDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** The stored source to edit; omit to connect a new one. */
  source?: DataSource;
}

const sameConnection = (draft: ConnectionDraft, source: DataSource) =>
  JSON.stringify({ ...draft, name: "", password: "" }) ===
  JSON.stringify({ ...draftOfSource(source), name: "", password: "" });

/** Whether `connection` reaches the database `source` does, as the same user. */
const sameEndpoint = (connection: ConnectionInput, source: DataSource) =>
  connection.host === source.host &&
  connection.port === source.port &&
  connection.database === source.database &&
  connection.username === source.username &&
  connection.sslMode === source.sslMode;

interface SaveInput {
  /** The new endpoint and password, when they changed: tested, then saved with the rest. */
  connection: ConnectionInput | null;
  name: string;
  settings: Pick<ConnectionInput, "accessMode" | "schemas">;
  source: DataSource;
}

/**
 * Saves an edited source in one call, all of it or nothing: with a changed endpoint or password
 * through `updateConnection` (it tests them first, and the saved password never goes to another
 * host), which saves the name, schemas and access mode with them; else through `update`. In
 * `workspace`, the page's.
 */
const saveSource =
  (workspace: string) =>
  ({ connection, name, settings, source }: SaveInput) => {
    const changes = { ...settings, dataSource: source.id, name };
    return connection
      ? client.dataSources.updateConnection(
          {
            ...changes,
            database: connection.database,
            host: connection.host,
            password: connection.password,
            port: connection.port,
            sslMode: connection.sslMode,
            username: connection.username,
          },
          inWorkspace(workspace),
        )
      : client.dataSources.update(changes, inWorkspace(workspace));
  };

const ConnectionDialogBody = ({ onOpenChange, source }: Omit<ConnectionDialogProps, "open">) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const workspace = useWorkspaceSlug();
  const [draft, setDraft] = useState<ConnectionDraft>(() =>
    source ? draftOfSource(source) : EMPTY_CONNECTION,
  );
  const [errors, setErrors] = useState<ConnectionErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<TestConnectionResult | null>(null);

  const test = useMutation(
    orpc.dataSources.test.mutationOptions({
      onError: (error) => setProblem(error.message),
      onSuccess: setResult,
    }),
  );
  const testConnection = useMutation(
    orpc.dataSources.testConnection.mutationOptions({
      onError: (error) => setProblem(error.message),
      onSuccess: setResult,
    }),
  );
  const create = useMutation(
    orpc.dataSources.create.mutationOptions({
      onError: (error) => setProblem(error.message),
      onSuccess: async ({ dataSource }) => {
        await refreshDataSources(queryClient);
        toast.success(`${dataSource.name} connected`);
        onOpenChange(false);
        router.push(settingsHref(workspace, `data-sources/${encodeURIComponent(dataSource.id)}`));
      },
    }),
  );
  const save = useMutation({
    mutationFn: saveSource(workspace),
    onError: (error) => setProblem(error.message),
    onSuccess: async () => {
      await refreshDataSources(queryClient);
      toast.success("Connection saved");
      onOpenChange(false);
    },
  });
  const testing = test.isPending || testConnection.isPending;
  const busy = testing || create.isPending || save.isPending;

  const change = (patch: Partial<ConnectionDraft>) => {
    setDraft((previous) => ({ ...previous, ...patch }));
    setErrors({});
    setResult(null);
    setProblem(null);
  };

  const runTest = () => {
    setProblem(null);
    setResult(null);
    if (source && draft.password === "") {
      if (sameConnection(draft, source)) {
        test.mutate({ dataSource: source.id });
      } else {
        setProblem("Enter the password to test the changed details.");
      }
      return;
    }
    const checked = connectionOf(draft);
    setErrors(checked.errors ?? {});
    if (checked.connection) {
      testConnection.mutate(checked.connection);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setProblem(null);
    const checked = namedConnectionOf(draft);
    setErrors(checked.errors ?? {});
    if (!checked.connection) {
      return;
    }
    const { name, ...connection } = checked.connection;
    if (source) {
      const moved = draft.password !== "" || !sameEndpoint(connection, source);
      if (moved && draft.password === "") {
        setProblem("Enter the password to save the changed connection details.");
        return;
      }
      save.mutate({
        connection: moved ? connection : null,
        name,
        settings: { accessMode: connection.accessMode, schemas: connection.schemas },
        source,
      });
    } else {
      create.mutate(checked.connection);
    }
  };

  return (
    <form className="flex min-h-0 flex-col gap-5" onSubmit={handleSubmit}>
      <DialogHeader>
        <DialogTitle>{source ? `Edit ${source.name}` : "Connect Postgres"}</DialogTitle>
        <DialogDescription>
          Records stay in your database; dataembed reads them live and never copies rows. Use a
          dedicated role with access to only the tables you want here.
        </DialogDescription>
      </DialogHeader>
      <div className="-mx-6 min-h-0 overflow-y-auto px-6">
        <ConnectionFields
          draft={draft}
          errors={errors}
          onChange={change}
          disabled={busy}
          passwordSet={source?.hasPassword ?? false}
        />
      </div>
      {result ? <TestResultPanel accessMode={draft.accessMode} result={result} /> : null}
      {problem ? <FieldError>{problem}</FieldError> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={runTest} loading={testing} disabled={busy}>
          Test connection
        </Button>
        <Button type="submit" loading={create.isPending || save.isPending} disabled={busy}>
          {source ? "Save" : "Connect"}
        </Button>
      </DialogFooter>
    </form>
  );
};

/** Connects a Postgres database, or edits a stored connection, with a test before saving. */
export const ConnectionDialog = ({ onOpenChange, open, source }: ConnectionDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] sm:max-w-2xl">
      {open ? <ConnectionDialogBody onOpenChange={onOpenChange} source={source} /> : null}
    </DialogContent>
  </Dialog>
);
