"use client";

import {
  DEFAULT_VIEW_LINK_ROWS,
  MAX_VIEW_LINK_ROWS,
  MIN_VIEW_LINK_PASSWORD,
  MIN_VIEW_LINK_ROWS,
  publishViewLinkInput,
} from "@repo/contract/view-link/view-link-schema";
import type { View } from "@repo/contract/view/view-schema";
import { Button } from "@repo/ui/components/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { Input } from "@repo/ui/components/input";
import { useAppForm } from "@repo/ui/lib/form";
import { toast } from "@repo/ui/lib/toast";
import { useMutation } from "@tanstack/react-query";
import { CopyIcon } from "lucide-react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { contractRule } from "#/components/forms/contract-rule.ts";
import { orpc } from "#/orpc/client.ts";

const EXPIRY_ITEMS = [
  { label: "1 day", value: "1" },
  { label: "7 days", value: "7" },
  { label: "30 days", value: "30" },
  { label: "Never", value: "never" },
];

const DAYS = { "1": 1, "30": 30, "7": 7, never: null } as const;

const isExpiry = (value: string): value is keyof typeof DAYS => Object.hasOwn(DAYS, value);

const linkName = contractRule(publishViewLinkInput.shape.name, "Enter a name.");

const ROWS_RULE = `Enter a whole number from ${MIN_VIEW_LINK_ROWS} to ${MAX_VIEW_LINK_ROWS.toLocaleString("en-US")}.`;

const rowsProblem = ({ value }: { value: number | null }) =>
  publishViewLinkInput.shape.rowLimit.safeParse(value).success ? undefined : ROWS_RULE;

const passwordProblem = ({ value }: { value: string }) =>
  value === "" || value.length >= MIN_VIEW_LINK_PASSWORD
    ? undefined
    : `Use at least ${MIN_VIEW_LINK_PASSWORD} characters, or none.`;

interface LinkForm {
  applyFilters: boolean;
  description: string;
  expiry: string | null;
  name: string;
  password: string;
  rowLimit: number | null;
}

const Published = ({ url }: { url: string }) => (
  <div className="grid gap-6">
    <DialogHeader>
      <DialogTitle>Link published</DialogTitle>
      <DialogDescription>
        Anyone with it can open the page, without an account. Revoke it from this view&apos;s menu
        or in Settings.
      </DialogDescription>
    </DialogHeader>
    <div className="flex gap-2">
      <Input readOnly value={url} aria-label="Public link" variant="code" />
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          void navigator.clipboard.writeText(url).then(() => toast.success("Link copied"));
        }}
      >
        <CopyIcon data-icon="inline-start" />
        Copy
      </Button>
    </div>
    <DialogFooter>
      <DialogClose render={<Button type="button" />}>Done</DialogClose>
    </DialogFooter>
  </div>
);

interface PublishViewLinkDialogProps {
  objectId: string;
  onClose: () => void;
  view: Pick<View, "id" | "name">;
}

/** Publishing exposes the view's records outside the workspace: submitting it is the confirmation. */
export const PublishViewLinkDialog = ({ objectId, onClose, view }: PublishViewLinkDialogProps) => {
  const workspace = useWorkspaceSlug();

  const publish = useMutation(
    orpc.viewLinks.publish.mutationOptions({ meta: { errorToast: false } }),
  );

  const defaults: LinkForm = {
    applyFilters: true,
    description: "",
    expiry: "7",
    name: view.name,
    password: "",
    rowLimit: DEFAULT_VIEW_LINK_ROWS,
  };

  const form = useAppForm({
    defaultValues: defaults,
    onSubmit: ({ value }) => {
      publish.mutate({
        applyFilters: value.applyFilters,
        description: value.description.trim() === "" ? undefined : value.description,
        expiresInDays: value.expiry !== null && isExpiry(value.expiry) ? DAYS[value.expiry] : 7,
        name: value.name,
        object: objectId,
        password: value.password === "" ? undefined : value.password,
        rowLimit: value.rowLimit ?? DEFAULT_VIEW_LINK_ROWS,
        view: view.id,
        workspace,
      });
    },
  });

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      busy={publish.isPending}
      onClose={onClose}
      onSubmit={async () => {
        await form.handleSubmit();
      }}
      done={publish.data ? <Published url={publish.data.link.url} /> : undefined}
      title={`Publish “${view.name}”`}
      description="A read-only page of this view’s records, as everyone sees the view, read fresh on each visit. Anyone with the link can open it, without an account."
      submit={
        <form.Subscribe selector={(state) => state.canSubmit}>
          {(canSubmit) => (
            <Button type="submit" disabled={!canSubmit} loading={publish.isPending}>
              Publish
            </Button>
          )}
        </form.Subscribe>
      }
    >
      <FieldGroup>
        <form.AppField name="name" validators={{ onChange: linkName }}>
          {(field) => <field.TextField label="Name" required autoComplete="off" />}
        </form.AppField>
        <form.AppField name="description">
          {(field) => <field.TextareaField label="Description" />}
        </form.AppField>
        <form.AppField name="password" validators={{ onChange: passwordProblem }}>
          {(field) => (
            <field.TextField
              label="Password"
              description="Optional. Asked of whoever opens the link."
              type="password"
              autoComplete="new-password"
            />
          )}
        </form.AppField>
        <form.AppField name="expiry">
          {(field) => <field.SelectField label="Expires after" options={EXPIRY_ITEMS} />}
        </form.AppField>
        <form.AppField name="rowLimit" validators={{ onChange: rowsProblem }}>
          {(field) => (
            <field.NumberField
              label="At most"
              description="Records the page shows."
              min={MIN_VIEW_LINK_ROWS}
              max={MAX_VIEW_LINK_ROWS}
              step={100}
            />
          )}
        </form.AppField>
        <form.AppField name="applyFilters">
          {(field) => (
            <field.CheckboxField
              label="Apply the view’s filters"
              description="Off: every record of the object, up to the limit."
            />
          )}
        </form.AppField>
        {publish.error ? <FieldError>{publish.error.message}</FieldError> : null}
      </FieldGroup>
    </FormDialog>
  );
};
