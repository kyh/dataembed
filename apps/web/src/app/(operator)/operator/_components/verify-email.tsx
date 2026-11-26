"use client";

import { OPERATOR_PATH } from "@repo/contract/waitlist/waitlist-schema";
import { Button } from "@repo/ui/components/button";
import { Field, FieldLabel } from "@repo/ui/components/field";
import { OTPInput } from "@repo/ui/components/otp-input";
import { toast } from "@repo/ui/components/sonner";
import { useMutation } from "@tanstack/react-query";

import { authClient } from "@/auth/auth-client";
import { codeErrorMessage, SIGN_IN_CODE_LENGTH, UNREACHABLE_MESSAGE } from "@/auth/sign-in-code";

type Attempt = "first" | "again";

/** An operator whose address isn't verified yet: sends the code that verifies it, again if asked. */
export const VerifyEmail = ({ email }: { email: string }) => {
  const send = useMutation({
    mutationFn: async (_attempt: Attempt) =>
      await authClient.emailOtp.sendVerificationOtp({
        email,
        fetchOptions: { throw: true },
        type: "email-verification",
      }),
  });

  const sent = send.isSuccess || send.variables === "again";

  const verify = async (otp: string) => {
    const answer = await authClient.emailOtp.verifyEmail({ email, otp }).catch(() => null);

    if (answer === null) {
      toast.error(UNREACHABLE_MESSAGE);

      return false;
    }

    if (answer.error) {
      toast.error(codeErrorMessage(answer.error));
    }

    return answer.error === null;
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
          <Field className="items-start">
            <FieldLabel className="sr-only" htmlFor="verification-code">
              Verification code
            </FieldLabel>
            <OTPInput
              id="verification-code"
              length={SIGN_IN_CODE_LENGTH}
              group
              autoFocus
              className="items-start"
              verify={verify}
              onSuccess={() => {
                window.location.replace(OPERATOR_PATH);
              }}
            />
          </Field>
          <Button
            type="button"
            variant="ghost"
            loading={send.isPending}
            onClick={() => {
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
