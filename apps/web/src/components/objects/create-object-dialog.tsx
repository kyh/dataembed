"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import { toast } from "@repo/ui/components/sonner";

import { nameKey } from "@repo/contract/workspace/display-name";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/react";

import { IconPicker } from "./icon-picker";
import { refetchNamesOnConflict } from "./refetch-names-on-conflict";

/** "Companies" → "Company", "Deals" → "Deal": a starting point the person can correct. */
const singularOf = (plural: string): string => {
  const trimmed = plural.trim();
  if (/ies$/iu.test(trimmed)) {
    return `${trimmed.slice(0, -3)}y`;
  }
  if (/(?:ss|us)$/iu.test(trimmed) || !/s$/iu.test(trimmed)) {
    return trimmed;
  }
  return trimmed.slice(0, -1);
};

interface CreateObjectDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/**
 * Creates a custom object on the workspace's managed database (a real table with an id, a Name
 * field and timestamps), then opens its records.
 */
export const CreateObjectDialog = ({ onOpenChange, open }: CreateObjectDialogProps) => {
  const router = useRouter();
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const pluralId = useId();
  const singularId = useId();
  const [plural, setPlural] = useState("");
  const [singular, setSingular] = useState<string | null>(null);
  const [icon, setIcon] = useState("box");
  const singularValue = singular ?? singularOf(plural);
  // Object names can't repeat in a workspace (whatever their case): said before the server does.
  const objects = useQuery({ ...orpc.objects.list.queryOptions({ input: {} }), enabled: open });
  const taken =
    plural.trim() === ""
      ? undefined
      : objects.data?.objects.find((object) => nameKey(object.labelPlural) === nameKey(plural));

  const reset = () => {
    setPlural("");
    setSingular(null);
    setIcon("box");
  };

  const create = useMutation(
    orpc.objects.create.mutationOptions({
      onError: refetchNamesOnConflict(queryClient),
      onSuccess: async ({ object }) => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.objects.list.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
        ]);
        toast.success(`${object.labelPlural} created`);
        onOpenChange(false);
        reset();
        // A visit to this slug before it existed cached "Not found": drop it, so the page reads
        // the new object rather than throwing the old error.
        queryClient.removeQueries({
          queryKey: orpc.objects.get.key({ input: { object: object.slug } }),
        });
        router.push(objectHref(workspace, object.slug));
      },
    }),
  );

  const canSubmit =
    plural.trim() !== "" && singularValue.trim() !== "" && !taken && !create.isPending;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canSubmit) {
      create.mutate({ icon, labelPlural: plural.trim(), labelSingular: singularValue.trim() });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form className="grid gap-6" onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>New object</DialogTitle>
            <DialogDescription>
              A new table in your workspace database, with a Name field to start. Add more fields
              from its grid.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup className="gap-4">
            <Field data-invalid={taken !== undefined}>
              <FieldLabel htmlFor={pluralId}>Name (plural)</FieldLabel>
              <div className="flex gap-2">
                <IconPicker value={icon} onChange={setIcon} disabled={create.isPending} />
                <Input
                  id={pluralId}
                  autoFocus
                  value={plural}
                  maxLength={80}
                  placeholder="Projects"
                  disabled={create.isPending}
                  onChange={(event) => setPlural(event.target.value)}
                />
              </div>
              {taken ? (
                <FieldError>
                  This workspace already has an object called “{taken.labelPlural}”.
                </FieldError>
              ) : null}
            </Field>
            <Field>
              <FieldLabel htmlFor={singularId}>One record is a…</FieldLabel>
              <Input
                id={singularId}
                value={singularValue}
                maxLength={80}
                placeholder="Project"
                disabled={create.isPending}
                onChange={(event) => setSingular(event.target.value)}
              />
              <FieldDescription>Used in buttons like “Add project”.</FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit} loading={create.isPending}>
              Create object
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
