"use client";

import { useState } from "react";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";

import { OPERATOR_PATH } from "@repo/contract/waitlist/waitlist-schema";
import { authClient } from "@/auth/auth-client";

type Sending = "idle" | "sending" | "sent" | "sending-again";

/** An operator whose address isn't verified yet: sends the link that verifies it, again if asked. */
export const VerifyEmail = ({ email }: { email: string }) => {
  const [sending, setSending] = useState<Sending>("idle");

  const send = async () => {
    setSending(sending === "sent" ? "sending-again" : "sending");
    const { error } = await authClient.sendVerificationEmail({
      callbackURL: OPERATOR_PATH,
      email,
    });
    if (error) {
      setSending("idle");
      toast.error(error.message ?? "Couldn't send the email. Try again.");
      return;
    }
    setSending("sent");
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground text-sm">
        {email} is one of this deployment&apos;s operators. Verify it before you let anyone in: we
        email a link to it.
      </p>
      {sending === "sent" || sending === "sending-again" ? (
        <div className="flex flex-col items-start gap-2">
          <output className="text-sm">
            Sent to {email}: open the link in it to come back here.
          </output>
          <Button
            type="button"
            variant="ghost"
            loading={sending === "sending-again"}
            onClick={() => {
              void send();
            }}
          >
            Send another link
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          loading={sending === "sending"}
          onClick={() => {
            void send();
          }}
        >
          Email me a verification link
        </Button>
      )}
    </div>
  );
};
