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
  DataSource,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import { orpc } from "@/orpc/react";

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
  const update = useMutation(
    orpc.dataSources.update.mutationOptions({
      onError: (error) => setProblem(error.message),
      onSuccess: async () => {
        await invalidate();
        toast.success("Connection saved");
        onOpenChange(false);
      },
    }),
  );
  const busy = test.isPending || create.isPending || update.isPending;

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
        test.mutate({ id: source.id });
      } else {
        setProblem("Enter the password to test the changed details.");
      }
      return;
    }
    const { connection, error } = connectionOf(draft);
    if (connection) {
      test.mutate(connection);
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
      update.mutate({
        ...connection,
        id: source.id,
        name,
        password: draft.password === "" ? undefined : draft.password,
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
        <Button
          type="button"
          variant="outline"
          onClick={runTest}
          loading={test.isPending}
          disabled={busy}
        >
          Test connection
        </Button>
        <Button type="submit" loading={create.isPending || update.isPending} disabled={busy}>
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
