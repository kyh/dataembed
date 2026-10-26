import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { invitationEmailText, invitationLink, sendInvitationEmail } from "./invitation-email";

const invite = {
  email: "ada@example.com",
  id: "inv_123",
  inviterName: "Olive",
  role: "admin",
  workspaceName: "Acme",
};

describe("invitation email", () => {
  test("names the inviter, the workspace and the role, and links to the invitation", () => {
    const link = invitationLink("https://crm.example.com", invite.id);
    assert.equal(link, "https://crm.example.com/invite/inv_123");
    const text = invitationEmailText(invite, link);
    assert.match(text, /^Olive invited you to join Acme on Dataembed as an admin\./u);
    assert.ok(text.includes(link));
    assert.match(invitationEmailText({ ...invite, role: "member" }, link), /as a member\./u);
  });

  test("in production without an email key, nothing is sent and the invitation still stands", async (context) => {
    const environment = process.env.NODE_ENV;
    const warn = context.mock.method(console, "warn", () => {});
    process.env.NODE_ENV = "production";
    try {
      // sendEmail would throw here; the invitation must not fail.
      await sendInvitationEmail(invite, "https://crm.example.com");
    } finally {
      process.env.NODE_ENV = environment;
    }
    assert.equal(warn.mock.callCount(), 1);
    const [message] = warn.mock.calls[0]?.arguments ?? [];
    assert.match(String(message), /invitation inv_123: no email sent/u);
    assert.ok(!String(message).includes(invite.email), "no address in the log");
  });
});
