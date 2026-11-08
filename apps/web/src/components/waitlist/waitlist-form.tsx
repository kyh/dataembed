"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useAppForm } from "@repo/ui/lib/form";
import { cn } from "cn";

import { waitlistEmailInput } from "@repo/contract/waitlist/waitlist-schema";
import { orpc } from "@/orpc/client";

interface WaitlistFormProps {
  className?: string;
  /** An address to start from: the one a refused sign-up used. */
  defaultEmail?: string;
  /** The submit button's look: the landing page's rounded call to action, or the app's. */
  variant?: "alternative" | "default";
}

/** Puts an address on the waitlist; once it is there, says so in the form's place. */
export const WaitlistForm = ({
  className,
  defaultEmail = "",
  variant = "default",
}: WaitlistFormProps) => {
  const [joined, setJoined] = useState<string | null>(null);
  const join = useMutation(orpc.waitlist.join.mutationOptions());

  const form = useAppForm({
    defaultValues: { email: defaultEmail },
    onSubmit: async ({ value }) => {
      try {
        await join.mutateAsync(value);
        setJoined(value.email.trim());
      } catch {
        // Refused (too many tries from this address): the mutation's toast says why, and the
        // form stays to try again.
      }
    },
    validators: { onSubmit: waitlistEmailInput },
  });

  if (joined !== null) {
    return (
      <output className={cn("block text-sm", className)}>
        You&apos;re on the list. We&apos;ll email {joined} once you&apos;re in.
      </output>
    );
  }

  return (
    <form
      className={cn("flex items-start gap-2", className)}
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppField name="email" validators={{ onBlur: waitlistEmailInput.shape.email }}>
        {(field) => (
          <field.TextField
            label="Email"
            labelClassName="sr-only"
            type="email"
            placeholder="name@example.com"
            autoCapitalize="none"
            autoComplete="email"
            autoCorrect="off"
            required
            className="min-w-0 flex-1"
          />
        )}
      </form.AppField>
      <form.AppForm>
        <form.SubmitButton variant={variant}>Join the waitlist</form.SubmitButton>
      </form.AppForm>
    </form>
  );
};
