"use client";

import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { useAppForm } from "@repo/ui/lib/form";

import { orpc } from "@/orpc/client";

const PROOF_DAYS = 1;

interface UnlockFormProps {
  cookieName: string;
  name: string;
  token: string;
}

/** Asks for the link's password; its proof goes in a cookie for this page alone, then it reloads. */
export const UnlockForm = ({ cookieName, name, token }: UnlockFormProps) => {
  const router = useRouter();

  const unlock = useMutation(
    orpc.viewLinks.unlock.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ proof }) => {
        if (proof === null) {
          return;
        }

        const secure = globalThis.location.protocol === "https:" ? "; Secure" : "";
        // oxlint-disable-next-line unicorn/no-document-cookie -- the proof is read by the page's server render, which only a cookie reaches; it is scoped to this link's path
        document.cookie = `${cookieName}=${proof}; Path=${globalThis.location.pathname}; Max-Age=${PROOF_DAYS * 86_400}; SameSite=Strict${secure}`;
        router.refresh();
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
        {unlock.data?.proof === null ? (
          <FieldError>That password isn&apos;t right.</FieldError>
        ) : null}
      </FieldGroup>
      <Button type="submit" loading={unlock.isPending || Boolean(unlock.data?.proof)}>
        Open
      </Button>
    </form>
  );
};
