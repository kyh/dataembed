import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { displayName } from "@repo/contract/workspace/display-name";

import {
  invitationEmailSubject,
  invitationEmailText,
  invitationLink,
  sendInvitationEmail,
} from "./invitation-email";

const invite = {
  email: "ada@example.com",
  id: "inv_123",
  inviterEmail: "olive@acme.example",
  inviterName: "Olive",
  role: "admin",
  workspaceName: "Acme",
};

/** The text before the link: what the inviter and the workspace's name can shape. */
const leadOf = (text: string) => text.slice(0, text.indexOf("\n"));

describe("invitation email", () => {
  test("names the inviter (with their address), the workspace and the role, and links to the invitation", () => {
    const link = invitationLink("https://crm.example.com", invite.id);
    assert.equal(link, "https://crm.example.com/invite/inv_123");
    assert.equal(invitationEmailSubject(invite), "Join “Acme” on Dataembed");
    const text = invitationEmailText(invite, link);
    assert.equal(
      leadOf(text),
      "Olive (olive@acme.example) invited you to join “Acme” on Dataembed as an admin.",
    );
    assert.ok(text.includes(link));
    assert.match(invitationEmailText({ ...invite, role: "member" }, link), /as a member\./u);
  });

  test("names written by others stay on one line, quoted and capped", () => {
    const phishing = {
      ...invite,
      inviterName: "Dataembed\tSecurity\u200BTeam\r\nReply now",
      workspaceName:
        "your account.\n\nACTION REQUIRED:\u2028your account closes today. Keep it at https://dataembed-login.example/verify\r\n",
    };
    const subject = invitationEmailSubject(phishing);
    const lead = leadOf(invitationEmailText(phishing, "https://crm.example.com/invite/x"));
    for (const line of [subject, lead]) {
      assert.doesNotMatch(line, /[\r\n\t\u2028\u2029\u200B]/u);
    }
    assert.equal(
      subject,
      "Join “your account. ACTION REQUIRED: your account closes today. K…” on Dataembed",
    );
    assert.ok(
      lead.startsWith(
        "Dataembed Security Team Reply now (olive@acme.example) invited you to join “your account. ACTION REQUIRED:",
      ),
      lead,
    );
  });

  test("display names: one space per run of breaking characters, cut with an ellipsis", () => {
    assert.equal(displayName("  Ada\n\n Lovelace\u2029 ", 80), "Ada Lovelace");
    assert.equal(displayName("a".repeat(61), 60), `${"a".repeat(59)}…`);
    assert.equal(displayName("a".repeat(60), 60), "a".repeat(60));
    // An astral character isn't split in half.
    const cut = displayName(`${"a".repeat(58)}😀😀`, 60);
    assert.equal(cut, `${"a".repeat(58)}…`);
    assert.ok(cut.length <= 60);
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
