"use client";

import { joinWaitlistInput } from "@repo/contract/waitlist/waitlist-schema";
import { InputGroupButton } from "@repo/ui/components/input-group";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation } from "@tanstack/react-query";
import { cn } from "cn";
import { CornerDownLeftIcon, MailIcon } from "lucide-react";
import { useState } from "react";

import { orpc } from "#/orpc/client.ts";

interface WaitlistFormProps {
  className?: string;
  /** An address to start from: the one a refused sign-up used. */
  defaultEmail?: string;
}

/** Puts an address on the waitlist; once it is there, says so in the form's place. */
export const WaitlistForm = ({ className, defaultEmail = "" }: WaitlistFormProps) => {
  const [joined, setJoined] = useState<string | null>(null);
  const join = useMutation(orpc.waitlist.join.mutationOptions());

  const form = useAppForm({
    defaultValues: { email: defaultEmail },
    onSubmit: ({ value }) => {
      join.mutate(value, {
        onSuccess: () => {
          setJoined(value.email.trim());
        },
      });
    },
    validators: { onSubmit: joinWaitlistInput },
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
      className={cn(
        "[--field-height:2.25rem] touch:[--field-height:2.75rem] [&_input]:pt-0 [&_input]:pb-0.5 [&_input]:leading-5",
        className,
      )}
      onSubmit={(event) => {
        event.preventDefault();

        if (!join.isPending) {
          void form.handleSubmit();
        }
      }}
    >
      <form.AppField name="email">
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
            startAddon={<MailIcon />}
            endAddon={
              <InputGroupButton
                type="submit"
                size="icon-sm"
                className="size-7 touch:-mr-1 touch:size-9"
                aria-label="Join the waitlist"
                title="Join the waitlist"
                loading={join.isPending}
              >
                <CornerDownLeftIcon className="text-subtle-foreground group-has-[input:not(:placeholder-shown)]/input-group:text-foreground group-hover/button:text-foreground group-focus-visible/button:text-foreground" />
              </InputGroupButton>
            }
          />
        )}
      </form.AppField>
    </form>
  );
};
