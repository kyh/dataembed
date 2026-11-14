// The one way email goes out, in the mode the deployment's keys set once at load. `deliverEmail`
// never throws: it answers what became of the message. Callers deliver after their change commits,
// so a send never fails or rolls back what it announces. Outside log mode no log line holds an
// address or a body: reset and verification bodies carry live tokens.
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
): EmailMode => {
  if (RESEND_API_KEY !== undefined) {
    return { apiKey: RESEND_API_KEY, from: EMAIL_FROM, kind: "resend" };
  }
  return production ? { kind: "off" } : { kind: "log" };
};

export const EMAIL_MODE = emailModeOf(env, process.env.NODE_ENV === "production");

const TEST_SENDER_WARNING =
  "EMAIL_FROM is on resend.dev, which only delivers to the Resend account's own address: password resets and invitations won't reach anyone else. Set it to an address on a domain verified in Resend";

const NO_EMAIL_WARNING =
  "RESEND_API_KEY is unset: this deployment sends no email. Invitations and let-ins answer with their links, password reset is off, and operators can't verify their address.";

/** For the boot log: what the mode means for whoever runs the deployment, if anything. */
export const emailModeWarning = (mode: EmailMode): string | null => {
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

/** No answer, or a server error: the send may yet go through, or may have gone out already. */
const mayHaveFailedInTransit = ({ statusCode }: ErrorResponse) =>
  statusCode === null || statusCode >= 500;

// A send whose fate is unknown is tried once more under the same key, which Resend answers with
// the first try's outcome: an email that went out isn't sent twice.
const sendThroughResend = async (
  message: EmailMessage,
  mode: Extract<EmailMode, { kind: "resend" }>,
): Promise<EmailDelivery> => {
  const email = { from: mode.from, subject: message.subject, text: message.text, to: message.to };
  const options = { idempotencyKey: randomUUID() };
  try {
    const resend = new Resend(mode.apiKey);
    const send = () => resend.emails.send(email, options);
    const first = await send();
    const { error } = first.error && mayHaveFailedInTransit(first.error) ? await send() : first;
    if (error === null) {
      return "sent";
    }
    console.error(
      `[send-email] ${message.label}: Resend didn't send it (${error.statusCode ?? "no answer"})`,
      error.message,
    );
    return "failed";
  } catch (error) {
    console.error(`[send-email] ${message.label}: the Resend client failed`, error);
    return "failed";
  }
};

export const deliverEmail = async (
  message: EmailMessage,
  mode: EmailMode = EMAIL_MODE,
): Promise<EmailDelivery> => {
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
