import { randomUUID } from "node:crypto";

import type { EmailDelivery } from "@repo/contract/email-delivery";
import type { ErrorResponse } from "resend";
import { Resend } from "resend";

import { env } from "../env";

export type EmailMode =
  | { apiKey: string; from: string; kind: "resend" }
  | { kind: "log" }
  | { kind: "off" };

export interface EmailMessage {
  /** For logs only, never the address: `invitation <id>`, `waitlist approval`, `password reset`. */
  label: string;
  subject: string;
  text: string;
  to: string;
}

/** A key sends through Resend; without one production sends nothing, and development logs it. */
export const emailModeOf = (
  { EMAIL_FROM, RESEND_API_KEY }: Pick<typeof env, "EMAIL_FROM" | "RESEND_API_KEY">,
  production: boolean,
) => {
  if (RESEND_API_KEY !== undefined) {
    return { apiKey: RESEND_API_KEY, from: EMAIL_FROM, kind: "resend" } satisfies EmailMode;
  }

  return (production ? { kind: "off" } : { kind: "log" }) satisfies EmailMode;
};

export const EMAIL_MODE = emailModeOf(env, process.env.NODE_ENV === "production");

const TEST_SENDER_WARNING =
  "EMAIL_FROM is on resend.dev, which only delivers to the Resend account's own address: password resets and invitations won't reach anyone else. Set it to an address on a domain verified in Resend";

const NO_EMAIL_WARNING =
  "RESEND_API_KEY is unset: this deployment sends no email. Invitations and let-ins answer with their links, password reset is off, nobody's address is verified (an invitation or the waitlist trusts the address typed at sign-up), and operators can't verify theirs.";

/** For the boot log: what the mode means for whoever runs the deployment, if anything. */
export const emailModeWarning = (mode: EmailMode) => {
  switch (mode.kind) {
    case "resend": {
      return mode.from.includes("@resend.dev") ? TEST_SENDER_WARNING : null;
    }

    case "off": {
      return NO_EMAIL_WARNING;
    }

    case "log": {
      return null;
    }

    default: {
      return mode satisfies never;
    }
  }
};

const mayHaveFailedInTransit = ({ statusCode }: ErrorResponse) =>
  statusCode === null || statusCode >= 500;

const sendThroughResend = async (
  message: EmailMessage,
  mode: Extract<EmailMode, { kind: "resend" }>,
) => {
  const email = { from: mode.from, subject: message.subject, text: message.text, to: message.to };
  const options = { idempotencyKey: randomUUID() };

  try {
    const resend = new Resend(mode.apiKey);
    const send = async () => await resend.emails.send(email, options);
    const first = await send();
    const { error } = first.error && mayHaveFailedInTransit(first.error) ? await send() : first;

    if (error === null) {
      return "sent" satisfies EmailDelivery;
    }

    console.error(
      `[send-email] ${message.label}: Resend didn't send it (${error.statusCode ?? "no answer"})`,
      error.message,
    );

    return "failed" satisfies EmailDelivery;
  } catch (error) {
    console.error(`[send-email] ${message.label}: the Resend client failed`, error);

    return "failed" satisfies EmailDelivery;
  }
};

export const deliverEmail: (
  message: EmailMessage,
  mode?: EmailMode,
) => Promise<EmailDelivery> = async (message: EmailMessage, mode: EmailMode = EMAIL_MODE) => {
  switch (mode.kind) {
    case "resend": {
      return await sendThroughResend(message, mode);
    }

    case "log": {
      console.log(`[send-email] ${message.label}: not sent (RESEND_API_KEY unset), logged here`);
      console.log(`[send-email] to: ${message.to}`);
      console.log(`[send-email] subject: ${message.subject}`);
      console.log(`[send-email] body: ${message.text}`);

      return "logged";
    }

    case "off": {
      console.warn(`[send-email] ${message.label}: not sent (this deployment sends no email)`);

      return "off";
    }

    default: {
      return mode satisfies never;
    }
  }
};
