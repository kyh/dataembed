"use client";

import { OPERATOR_PATH } from "@repo/contract/waitlist/waitlist-schema";
import { Button } from "@repo/ui/components/button";
import { Field, FieldError, FieldLabel } from "@repo/ui/components/field";
import { OTPInput } from "@repo/ui/components/otp-input";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { answerOf } from "#/auth/auth-answer.ts";
import { authClient } from "#/auth/auth-client.ts";
import { codeErrorMessage, SIGN_IN_CODE_LENGTH, UNREACHABLE_MESSAGE } from "#/auth/sign-in-code.ts";

type Attempt = "first" | "again";

const CODE_ERROR_ID = "verification-code-error";

/** An operator whose address isn't verified yet: sends the code that verifies it, again if asked. */
export const VerifyEmail = ({ email }: { email: string }) => {
  const [error, setError] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: async (_attempt: Attempt) =>
      await authClient.emailOtp.sendVerificationOtp({
        email,
        type: "email-verification",
      }),
  });

  const sent = send.isSuccess || send.variables === "again";

  const verify = async (otp: string) => {
    const answer = await answerOf(authClient.emailOtp.verifyEmail({ email, otp })).catch(
      () => null,
    );

    if (answer === null) {
      setError(UNREACHABLE_MESSAGE);

      return null;
    }

    if (answer.error) {
      setError(codeErrorMessage(answer.error));

      return null;
    }

    return answer;
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground text-sm">
        {email} is one of this deployment&apos;s operators. Verify it before you let anyone in: we
        email a code to it.
      </p>
      {sent ? (
        <div className="flex flex-col items-start gap-4">
          <output className="text-sm">
            Sent a {SIGN_IN_CODE_LENGTH}-digit code to {email}: enter it here.
          </output>
          <Field className="items-start" data-invalid={error !== null}>
            <FieldLabel className="sr-only" htmlFor="verification-code">
              Verification code
            </FieldLabel>
            <OTPInput
              id="verification-code"
              length={SIGN_IN_CODE_LENGTH}
              group
              autoFocus
              className="items-start"
              aria-invalid={error !== null || undefined}
              aria-describedby={error === null ? undefined : CODE_ERROR_ID}
              verify={verify}
              onValueChange={() => {
                setError(null);
              }}
              onSuccess={() => {
                window.location.replace(OPERATOR_PATH);
              }}
            />
            <FieldError id={CODE_ERROR_ID}>{error}</FieldError>
          </Field>
          <Button
            type="button"
            variant="ghost"
            loading={send.isPending}
            onClick={() => {
              setError(null);
              send.mutate("again");
            }}
          >
            Send another code
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          loading={send.isPending}
          onClick={() => {
            send.mutate("first");
          }}
        >
          Email me a verification code
        </Button>
      )}
    </div>
  );
};
