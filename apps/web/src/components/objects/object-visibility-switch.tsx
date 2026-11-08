"use client";

import { useMutation } from "@tanstack/react-query";
import { Switch } from "@repo/ui/components/switch";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/**
 * On while the sidebar, the home page and the command menu list a table; off hides it there for
 * everyone (it stays readable and writable). Owners and admins only: render it for them. It shows
 * the state asked for until the objects are read again.
 */
export const ObjectVisibilitySwitch = ({
  id,
  object,
}: {
  id?: string;
  object: Pick<CrmObject, "id" | "isHidden" | "labelPlural">;
}) => {
  const workspace = useWorkspaceSlug();
  const update = useMutation(orpc.objects.update.mutationOptions());
  const hidden = update.isPending ? (update.variables.isHidden ?? false) : object.isHidden;
  return (
    <Switch
      id={id}
      aria-label={id === undefined ? `Show ${object.labelPlural} in the sidebar` : undefined}
      checked={!hidden}
      disabled={update.isPending}
      onCheckedChange={(shown) => update.mutate({ isHidden: !shown, object: object.id, workspace })}
    />
  );
};
