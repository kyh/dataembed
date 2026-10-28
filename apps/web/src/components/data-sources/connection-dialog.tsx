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
import { client, orpc } from "@/orpc/react";

import type { ConnectionDraft } from "./connection-form";
import {
  ConnectionFields,
  connectionOf,
  draftOfSource,
  EMPTY_CONNECTION,
  TestResultPanel,
} from "./connection-form";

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
  /** The new endpoint and password, when they changed; saved (after a test) first. */
  connection: ConnectionInput | null;
  name: string;
  settings: Pick<ConnectionInput, "accessMode" | "schemas">;
  source: DataSource;
}

/**
 * Saves an edited source: a changed endpoint or password through `updateConnection` (it tests
 * them first, and the saved password never goes to another host), then the name, schemas and
 * access mode.
 */
const saveSource = async ({ connection, name, settings, source }: SaveInput) => {
  if (connection) {
    await client.dataSources.updateConnection({
      dataSource: source.id,
      database: connection.database,
      host: connection.host,
      password: connection.password,
      port: connection.port,
      sslMode: connection.sslMode,
      username: connection.username,
    });
  }
  return client.dataSources.update({ ...settings, dataSource: source.id, name });
};

const ConnectionDialogBody = ({ onOpenChange, source }: Omit<ConnectionDialogProps, "open">) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<ConnectionDraft>(() =>
    source ? draftOfSource(source) : EMPTY_CONNECTION,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<TestConnectionResult | null>(null);

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.dataSources.list.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.dataSources.get.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.objects.list.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
    ]);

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
        await invalidate();
        toast.success(`${dataSource.name} connected`);
        onOpenChange(false);
        router.push(`/settings/data-sources/${dataSource.id}`);
      },
    }),
  );
  const save = useMutation({
    mutationFn: saveSource,
    onError: async (error) => {
      setProblem(error.message);
      // A new endpoint may have been saved before the rest failed.
      await invalidate();
    },
    onSuccess: async () => {
      await invalidate();
      toast.success("Connection saved");
      onOpenChange(false);
    },
  });
  const testing = test.isPending || testConnection.isPending;
  const busy = testing || create.isPending || save.isPending;

  const change = (patch: Partial<ConnectionDraft>) => {
    setDraft((previous) => ({ ...previous, ...patch }));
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
    const { connection, error } = connectionOf(draft);
    if (connection) {
      testConnection.mutate(connection);
    } else {
      setProblem(error);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setProblem(null);
    const { connection, error } = connectionOf(draft);
    if (!connection) {
      setProblem(error);
      return;
    }
    const name = draft.name.trim();
    if (name === "") {
      setProblem("Give the connection a name.");
      return;
    }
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
      create.mutate({ ...connection, name });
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
