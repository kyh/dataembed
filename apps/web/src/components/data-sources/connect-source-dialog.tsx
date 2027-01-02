"use client";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { DataSourceFormProps } from "@repo/plugin-sdk/contributions/data-source-types";
import { Button } from "@repo/ui/components/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";
import { busyClose } from "@repo/ui/lib/busy-close";
import { toast } from "@repo/ui/lib/toast";
import { matchMutation, useIsMutating } from "@tanstack/react-query";
import { useState } from "react";

import { orpc } from "#/orpc/client.ts";
import { ContributionBoundary, UnknownContribution } from "#/plugin-host/contribution-boundary.tsx";
import { appRegistry } from "#/plugin-host/registry.ts";
import { sourceForms, STORED_SOURCE_TYPE } from "#/plugin-host/source-forms.ts";
import { usePluginCatalog } from "#/plugin-host/use-plugins.ts";

export const useSourceForms = () => {
  const { plugins } = usePluginCatalog();

  return sourceForms(
    appRegistry.dataSourceTypes,
    plugins.filter((plugin) => plugin.status.state === "enabled").map((plugin) => plugin.id),
  );
};

const SAVES = [
  orpc.dataSources.connect,
  orpc.dataSources.update,
  orpc.dataSources.updateConnection,
];

const useSaving = () =>
  useIsMutating({
    predicate: (mutation) =>
      SAVES.some((save) => matchMutation({ mutationKey: save.mutationKey() }, mutation)),
  }) > 0;

interface ConnectSourceDialogProps {
  /** Where a new source goes once connected; it stays on the page without one. */
  onConnected?: (dataSource: DataSource) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** A connection string to fill a new source's fields from (a `postgres://` link's). */
  pasted?: string;
  /** The stored source to edit; omit to connect a new one. */
  source?: DataSource;
}

/**
 * Connects a Postgres database, or edits a stored one. The dialog is the app's; its body
 * (description, fields, footer) is the `DataSourceForm` a plugin binds. The caller decides where a
 * new source goes once saved (`onConnected`). It holds while a save the plugin's form sent is out,
 * which it reads from the mutation cache, so the form stays to show how the save ends.
 */
export const ConnectSourceDialog = ({
  onConnected,
  onOpenChange,
  open,
  pasted,
  source,
}: ConnectSourceDialogProps) => {
  const { choices, resolve } = useSourceForms();
  const [chosen, setChosen] = useState<string | null>(null);
  const id = source || pasted !== undefined ? STORED_SOURCE_TYPE : chosen;
  const form = resolve(id);
  const title = form?.title ?? "a database";
  const Form = form?.binding.DataSourceForm;

  const onSaved: DataSourceFormProps["onSaved"] = ({ created, dataSource }) => {
    onOpenChange(false);

    if (created) {
      toast.success(`${dataSource.name} connected`);
      onConnected?.(dataSource);
    } else {
      toast.success("Connection saved");
    }
  };

  const alternative =
    id === null && choices.length > 1 ? (
      <div className="grid gap-2">
        {choices.map((choice) => (
          <Button
            key={choice.id}
            variant="secondary"
            onClick={() => {
              setChosen(choice.id);
            }}
          >
            {choice.title}
          </Button>
        ))}
      </div>
    ) : (
      <UnknownContribution title={title} />
    );

  const saving = useSaving();

  const close = busyClose({
    busy: saving,
    onClose: () => {
      onOpenChange(false);
    },
  });

  return (
    <Dialog
      open={open}
      {...close.root}
      onOpenChangeComplete={(shown) => {
        if (!shown) {
          setChosen(null);
        }
      }}
    >
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-2 sm:max-w-2xl"
        {...close.content}
      >
        <DialogHeader>
          <DialogTitle>{source ? `Edit ${source.name}` : `Connect ${title}`}</DialogTitle>
        </DialogHeader>
        {open ? (
          <ContributionBoundary id={form?.id ?? "data-source-type"} title={title}>
            {Form ? (
              <Form
                key={pasted ?? "typed"}
                onClose={() => {
                  onOpenChange(false);
                }}
                onSaved={onSaved}
                pasted={pasted ?? null}
                source={source ?? null}
              />
            ) : (
              alternative
            )}
          </ContributionBoundary>
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
