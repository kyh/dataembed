type SendEmailInput = {
  to: string;
  subject: string;
  text: string;
};

/**
 * Minimal transactional email helper. Sends via Resend's HTTP API when
 * RESEND_API_KEY is set. Outside production, an unset key logs the message
 * server-side so local dev flows (e.g. password reset) stay usable without an
 * email provider. In production an unset key throws — the body can contain a
 * live reset token, so it must never be written to logs there.
 */
export const sendEmail = async ({ to, subject, text }: SendEmailInput): Promise<void> => {
  const apiKey = process.env.RESEND_API_KEY;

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
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM ?? "Dataembed <onboarding@resend.dev>",
      to,
      subject,
      text,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to send email: ${response.status} ${await response.text()}`);
  }
};
