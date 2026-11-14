"use client";

import { useMutation } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";

import { OPERATOR_PATH } from "@repo/contract/waitlist/waitlist-schema";
import { authClient } from "@/auth/auth-client";

/** Which button sent it: while another link goes, the first one's "Sent" stays up. */
type Attempt = "first" | "again";

/** An operator whose address isn't verified yet: sends the link that verifies it, again if asked. */
export const VerifyEmail = ({ email }: { email: string }) => {
  // A failure toasts, as every mutation's does, and the first button comes back.
  const send = useMutation({
    mutationFn: async (_attempt: Attempt) => {
      const { error } = await authClient.sendVerificationEmail({
        callbackURL: OPERATOR_PATH,
        email,
      });
      if (error) {
        throw new Error(error.message ?? "Couldn't send the email. Try again.");
      }
    },
  });
  const sent = send.isSuccess || (send.isPending && send.variables === "again");

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground text-sm">
        {email} is one of this deployment&apos;s operators. Verify it before you let anyone in: we
        email a link to it.
      </p>
      {sent ? (
        <div className="flex flex-col items-start gap-2">
          <output className="text-sm">
            Sent to {email}: open the link in it to come back here.
          </output>
          <Button
            type="button"
            variant="ghost"
            loading={send.isPending}
            onClick={() => send.mutate("again")}
          >
            Send another link
          </Button>
        </div>
      ) : (
        <Button type="button" loading={send.isPending} onClick={() => send.mutate("first")}>
          Email me a verification link
        </Button>
      )}
    </div>
  );
};
