"use client";

import type { DataObject } from "@repo/contract/object/object-schema";
import { Switch } from "@repo/ui/components/switch";
import { useMutation } from "@tanstack/react-query";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

/**
 * On while the sidebar, the home page and the command menu list a table; off hides it there for
 * everyone (it stays readable and writable). It shows the state asked for until the objects are
 * read again.
 */
export const ObjectVisibilitySwitch = ({
  id,
  object,
}: {
  id?: string;
  object: Pick<DataObject, "id" | "hidden" | "labelPlural">;
}) => {
  const workspace = useWorkspaceSlug();
  const update = useMutation(orpc.objects.update.mutationOptions());
  const hidden = update.isPending ? (update.variables.hidden ?? false) : object.hidden;

  return (
    <Switch
      id={id}
      aria-label={id === undefined ? `Show ${object.labelPlural} in the sidebar` : undefined}
      checked={!hidden}
      disabled={update.isPending}
      onCheckedChange={(shown) => {
        update.mutate({ hidden: !shown, object: object.id, workspace });
      }}
    />
  );
};
