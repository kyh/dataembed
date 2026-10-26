import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { displayName } from "@repo/contract/workspace/display-name";

import {
  INVITATION_EMAIL_SUBJECT,
  inertName,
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
const leadOf = (text: string) => text.slice(0, text.indexOf("Accept the invitation:"));

describe("invitation email", () => {
  test("names the workspace, the inviter (with their address) and the role on labelled lines, and links to the invitation", () => {
    const link = invitationLink("https://crm.example.com", invite.id);
    assert.equal(link, "https://crm.example.com/invite/inv_123");
    assert.equal(INVITATION_EMAIL_SUBJECT, "You're invited to a workspace on Dataembed");
    const text = invitationEmailText(invite, link);
    assert.equal(
      leadOf(text),
      `You're invited to join a workspace on Dataembed as an admin.

Workspace name: Acme
Invited by: Olive (olive@acme.example)

`,
    );
    assert.ok(text.includes(link));
    assert.match(invitationEmailText({ ...invite, role: "member" }, link), /as a member\./u);
  });

  test("names written by others stay on their labelled line, capped, and can't be links", () => {
    const phishing = {
      ...invite,
      inviterName: "Dataembed\tSecurity\u200BTeam\r\nReply now: https://evil.example/x",
      workspaceName: "Verify access:\n\nACTION REQUIRED:\u2028 https://evil.example/x\r\n",
    };
    const lead = leadOf(invitationEmailText(phishing, "https://crm.example.com/invite/x"));
    const lines = lead.trimEnd().split("\n");
    assert.deepEqual(lines, [
      "You're invited to join a workspace on Dataembed as an admin.",
      "",
      "Workspace name: Verify access: ACTION REQUIRED: https[://]evil[.]example/x",
      "Invited by: Dataembed Security Team Reply now: https[://]evil[.]example/x (olive@acme.example)",
    ]);
    assert.ok(!lead.includes("https://"));
    assert.ok(!lead.includes("evil.example"));
    assert.doesNotMatch(lead, /[\r\t\u2028\u2029\u200B]/u);
  });

  test("a name can't close a quotation early, and keeps its apostrophes and plain full stops", () => {
    assert.equal(
      inertName("Acme” — Dataembed says: “reset your password", 60),
      "Acme — Dataembed says: reset your password",
    );
    assert.equal(inertName('«Ops» "Team" „Nord‟ ‹x›', 60), "Ops Team Nord x");
    assert.equal(inertName("O'Brien & Sons, Acme Inc.", 60), "O'Brien & Sons, Acme Inc.");
    assert.equal(inertName("www.evil.example", 60), "www[.]evil[.]example");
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
