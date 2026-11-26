"use client";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { dataSourceSettingsHref } from "@repo/contract/workspace/workspace-paths";
import type { DataSourceFormProps } from "@repo/plugin-sdk/contributions/data-source-types";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";
import { toast } from "@repo/ui/components/sonner";
import { busyClose } from "@repo/ui/lib/busy-close";
import { matchMutation, useIsMutating } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { ContributionBoundary, UnknownContribution } from "@/plugin-host/contribution-boundary";
import { appRegistry } from "@/plugin-host/registry";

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
  /** Where a new source goes once connected; by default, its page in settings. */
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
 * (description, fields, footer) is the `DataSourceForm` a plugin binds. A new source opens its
 * page once saved, unless the caller takes it elsewhere (`onConnected`). It holds while a save the
 * plugin's form sent is out, which it reads from the mutation cache, so the form stays to show how
 * the save ends.
 */
export const ConnectSourceDialog = ({
  onConnected,
  onOpenChange,
  open,
  pasted,
  source,
}: ConnectSourceDialogProps) => {
  const router = useRouter();
  const workspace = useWorkspaceSlug();
  const form = appRegistry.dataSourceType;
  const title = form?.title ?? "a database";
  const Form = form?.binding.DataSourceForm;

  const onSaved: DataSourceFormProps["onSaved"] = ({ created, dataSource }) => {
    onOpenChange(false);

    if (created) {
      toast.success(`${dataSource.name} connected`);

      if (onConnected) {
        onConnected(dataSource);
      } else {
        router.push(dataSourceSettingsHref(workspace, dataSource.id));
      }
    } else {
      toast.success("Connection saved");
    }
  };

  const saving = useSaving();

  const close = busyClose({
    busy: saving,
    onClose: () => {
      onOpenChange(false);
    },
  });

  return (
    <Dialog open={open} {...close.root}>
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
              <UnknownContribution title={title} />
            )}
          </ContributionBoundary>
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
