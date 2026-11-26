"use client";

import {
  collapseDisplayText,
  hasVisibleText,
  PERSON_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { Button } from "@repo/ui/components/button";
import { FieldGroup } from "@repo/ui/components/field";
import { toast } from "@repo/ui/components/sonner";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { z } from "zod";

import { authClient } from "@/auth/auth-client";
import { SettingsCard, SettingsPage } from "@/components/settings/settings-page";

interface AccountSettingsProps {
  email: string;
  name: string;
}

const typedPersonName = z
  .string()
  .refine((typed) => hasVisibleText(collapseDisplayText(typed)), "Enter your name.");

const NameForm = ({ name }: { name: string }) => {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();

  const rename = useMutation({
    mutationFn: async (next: string) =>
      await authClient.updateUser({ fetchOptions: { throw: true }, name: next }),
    onSuccess: () => {
      toast.success("Name saved");
      startRefresh(() => {
        router.refresh();
      });
    },
  });

  const form = useAppForm({
    defaultValues: { name },
    onSubmit: ({ value }) => {
      rename.mutate(collapseDisplayText(value.name));
    },
  });

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup className="gap-4">
        <form.AppField name="name" validators={{ onChange: typedPersonName }}>
          {(field) => (
            <field.TextField
              label="Name"
              description="How your teammates see you: in members, activity and invitations."
              required
              autoComplete="name"
              maxLength={PERSON_NAME_MAX_LENGTH}
              className="[&_input]:max-w-sm"
            />
          )}
        </form.AppField>
      </FieldGroup>
      <div>
        <form.Subscribe
          selector={(state) => state.canSubmit && collapseDisplayText(state.values.name) !== name}
        >
          {(changed) => (
            <Button
              type="submit"
              size="sm"
              disabled={!changed}
              loading={rename.isPending || refreshing}
            >
              Save
            </Button>
          )}
        </form.Subscribe>
      </div>
    </form>
  );
};

/** The signed-in person's own profile: the same in every workspace they belong to. */
export const AccountSettings = ({ email, name }: AccountSettingsProps) => (
  <SettingsPage title="Account" description="Your profile, the same in every workspace you're in.">
    <SettingsCard title="Profile">
      <NameForm key={name} name={name} />
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">Email</span>
        <span className="text-sm [overflow-wrap:anywhere]">{email}</span>
        <span className="text-sm text-muted-foreground">You sign in with it.</span>
      </div>
    </SettingsCard>
  </SettingsPage>
);
