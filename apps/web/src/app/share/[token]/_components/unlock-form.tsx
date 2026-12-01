"use client";

import { Button } from "@repo/ui/components/button";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { orpc } from "#/orpc/client.ts";

interface UnlockFormProps {
  name: string;
  token: string;
}

/** Asks for the link's password; the server keeps its proof in a cookie for this page alone, then it reloads. */
export const UnlockForm = ({ name, token }: UnlockFormProps) => {
  const router = useRouter();

  const unlock = useMutation(
    orpc.viewLinks.unlock.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ unlocked }) => {
        if (unlocked) {
          router.refresh();
        }
      },
    }),
  );

  const form = useAppForm({
    defaultValues: { password: "" },
    onSubmit: ({ value }) => {
      unlock.mutate({ password: value.password, token });
    },
  });

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="grid gap-1">
        <h1 className="text-xl font-semibold">{name}</h1>
        <p className="text-sm text-muted-foreground">This page is protected. Enter its password.</p>
      </div>
      <FieldGroup>
        <form.AppField name="password">
          {(field) => (
            <field.TextField
              label="Password"
              type="password"
              autoComplete="current-password"
              required
            />
          )}
        </form.AppField>
        {unlock.error ? <FieldError>{unlock.error.message}</FieldError> : null}
        {unlock.data?.unlocked === false ? (
          <FieldError>That password isn&apos;t right.</FieldError>
        ) : null}
      </FieldGroup>
      <Button type="submit" loading={unlock.isPending || unlock.data?.unlocked === true}>
        Open
      </Button>
    </form>
  );
};
