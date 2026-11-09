import { env } from "../env";

interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
}

export const TEST_SENDER_WARNING =
  "EMAIL_FROM is on resend.dev, which only delivers to the Resend account's own address: password resets and invitations won't reach anyone else. Set it to an address on a domain verified in Resend";

export const sendsFromTestSender = ({
  EMAIL_FROM,
  RESEND_API_KEY,
}: Pick<typeof env, "EMAIL_FROM" | "RESEND_API_KEY">) =>
  Boolean(RESEND_API_KEY) && EMAIL_FROM.includes("@resend.dev");

// In production an unset key throws: the body can hold a live reset token, which must never be logged.
export const sendEmail = async ({ to, subject, text }: SendEmailInput): Promise<void> => {
  const apiKey = env.RESEND_API_KEY;

  if (!apiKey) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "RESEND_API_KEY is not set — cannot send email in production. Configure a Resend key.",
      );
    }
    console.log(`[send-email] dev fallback (RESEND_API_KEY unset) — email not sent`);
    console.log(`[send-email] to: ${to}`);
    console.log(`[send-email] subject: ${subject}`);
    console.log(`[send-email] body: ${text}`);
    return;
  }

  const response = await fetch("https://api.resend.com/emails", {
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      subject,
      text,
      to,
    }),
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`Failed to send email: ${response.status} ${await response.text()}`);
  }
};
