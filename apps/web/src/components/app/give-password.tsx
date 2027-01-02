"use client";

import { setPasswordInput } from "@repo/contract/data-source/data-source-schema";
import type { ReadFailure } from "@repo/contract/failure";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { useAppForm } from "@repo/ui/lib/form";
import { toast } from "@repo/ui/lib/toast";
import { useMutation } from "@tanstack/react-query";
import { KeyRoundIcon } from "lucide-react";
import { useState } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { contractRule } from "#/components/forms/contract-rule.ts";
import { orpc } from "#/orpc/client.ts";

const passwordRule = contractRule(setPasswordInput.shape.password, "Enter the password.");

/**
 * What a local source's computer asked for: its database's password, sent to that computer's
 * bridge to keep (the Keychain in the Mac app, `pnpm bridge`'s own file), never stored here. For
 * those who may give it; nothing for anyone else.
 */
export const GivePasswordButton = ({ dataSource }: { dataSource: string }) => {
  const workspace = useWorkspaceSlug();
  const mayGive = useMayCall(["dataSources", "setPassword"]);
  const [open, setOpen] = useState(false);

  const save = useMutation(
    orpc.dataSources.setPassword.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ dataSource: given }) => {
        setOpen(false);
        toast.success(
          given.health.state === "ok"
            ? `${given.name} signs in with it`
            : `Kept on its computer. ${given.name}: ${given.health.state.replaceAll("_", " ")}`,
        );
      },
    }),
  );

  const form = useAppForm({
    defaultValues: { password: "" },
    onSubmit: ({ value }) => {
      save.mutate({ dataSource, password: value.password, workspace });
    },
  });

  if (!mayGive) {
    return null;
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => {
          setOpen(true);
        }}
      >
        <KeyRoundIcon data-icon="inline-start" />
        Enter the password
      </Button>
      <FormDialog
        className="sm:max-w-md"
        open={open}
        onOpenChange={setOpen}
        busy={save.isPending}
        onClose={() => {
          form.reset();
          save.reset();
        }}
        onSubmit={async () => {
          await form.handleSubmit();
        }}
        title="Enter the database’s password"
        description="It goes to the computer this database is on, and is kept there alone: in the Mac app’s Keychain, or pnpm bridge’s own file. dataembed’s server stores none."
        submit={
          <Button type="submit" loading={save.isPending}>
            Send to the computer
          </Button>
        }
      >
        <FieldGroup>
          <form.AppField name="password" validators={{ onChange: passwordRule }}>
            {(field) => <field.TextField label="Password" type="password" autoComplete="off" />}
          </form.AppField>
          {save.error ? <FieldError>{save.error.message}</FieldError> : null}
        </FieldGroup>
      </FormDialog>
    </>
  );
};

/** A failed read's way past a computer's ask for its password, for a grid's `failureAction`. */
export const passwordAction = (read: ReadFailure) =>
  read.failure.kind === "needs_password" ? (
    <GivePasswordButton dataSource={read.failure.dataSource} />
  ) : null;
