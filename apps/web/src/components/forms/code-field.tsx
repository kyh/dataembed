"use client";

import { Field, FieldError, FieldLabel } from "@repo/ui/components/field";
import { OTPInput } from "@repo/ui/components/otp-input";

import { SIGN_IN_CODE_LENGTH } from "#/auth/sign-in-code.ts";

/** An emailed code, checked by `verify` once every digit is in; its label is for screen readers. */
export const CodeField = <TAccepted,>({
  error,
  id,
  label,
  onSuccess,
  onValueChange,
  verify,
}: Pick<
  React.ComponentProps<typeof OTPInput<TAccepted>>,
  "onSuccess" | "onValueChange" | "verify"
> & {
  error: string | null;
  id: string;
  label: string;
}) => {
  const errorId = `${id}-error`;

  return (
    <Field className="items-start" data-invalid={error !== null}>
      <FieldLabel className="sr-only" htmlFor={id}>
        {label}
      </FieldLabel>
      <OTPInput
        id={id}
        length={SIGN_IN_CODE_LENGTH}
        group
        autoFocus
        className="items-start"
        aria-invalid={error !== null || undefined}
        aria-describedby={error === null ? undefined : errorId}
        verify={verify}
        onValueChange={onValueChange}
        onSuccess={onSuccess}
      />
      <FieldError id={errorId}>{error}</FieldError>
    </Field>
  );
};
