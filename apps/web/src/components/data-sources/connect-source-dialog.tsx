"use client";

import { useRouter } from "next/navigation";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";
import { toast } from "@repo/ui/components/sonner";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import type { ConnectionFormProps } from "@repo/plugin-sdk/contributions/connection-forms";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { ContributionBoundary, UnknownContribution } from "@/plugins/contribution-boundary";
import { appRegistry } from "@/plugins/registry";

interface ConnectSourceDialogProps {
  /** Where a new source goes once connected; by default, its page in settings. */
  onConnected?: (dataSource: DataSource) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** The stored source to edit; omit to connect a new one. */
  source?: DataSource;
}

/**
 * Connects a Postgres database, or edits a stored one. The dialog is the app's; its body
 * (description, fields, footer) is the `ConnectionForm` a plugin binds. A new source opens its
 * page once saved, unless the caller takes it elsewhere (`onConnected`).
 */
export const ConnectSourceDialog = ({
  onConnected,
  onOpenChange,
  open,
  source,
}: ConnectSourceDialogProps) => {
  const router = useRouter();
  const workspace = useWorkspaceSlug();
  const form = appRegistry.connectionForm;
  const title = form?.title ?? "a database";
  const Form = form?.binding.ConnectionForm;
  const onSaved: ConnectionFormProps["onSaved"] = ({ created, dataSource }) => {
    onOpenChange(false);
    if (created) {
      toast.success(`${dataSource.name} connected`);
      if (onConnected) {
        onConnected(dataSource);
      } else {
        router.push(settingsHref(workspace, `data-sources/${encodeURIComponent(dataSource.id)}`));
      }
    } else {
      toast.success("Connection saved");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-2 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{source ? `Edit ${source.name}` : `Connect ${title}`}</DialogTitle>
        </DialogHeader>
        {open ? (
          <ContributionBoundary id={form?.id ?? "connection-form"} title={title}>
            {Form ? (
              <Form onSaved={onSaved} source={source ?? null} />
            ) : (
              <UnknownContribution title={title} />
            )}
          </ContributionBoundary>
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
