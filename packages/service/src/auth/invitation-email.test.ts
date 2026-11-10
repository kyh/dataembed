import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { invitationLink } from "@repo/contract/workspace/workspace-paths";

import { inertName, invitationEmail } from "./invitation-email";

const invite = {
  email: "ada@example.com",
  id: "inv_123",
  inviterEmail: "olive@acme.example",
  inviterEmailVerified: true,
  inviterName: "Olive",
  role: "admin" as const,
  workspaceName: "Acme",
};

const ORIGIN = "https://crm.example.com";

/** The text before the link: what the inviter and the workspace's name can shape. */
const leadOf = (text: string) => text.slice(0, text.indexOf("Accept the invitation:"));

const textOf = (shown: Parameters<typeof invitationEmail>[0]) =>
  invitationEmail(shown, ORIGIN).text;

describe("invitation email", () => {
  test("goes to the invitee with the invitation's link, and logs as the invitation, never the address", () => {
    const message = invitationEmail(invite, ORIGIN);
    assert.equal(message.to, invite.email);
    assert.equal(message.subject, "You're invited to a workspace on Dataembed");
    assert.ok(message.text.includes(invitationLink(ORIGIN, invite.id)));
    assert.ok(message.label.includes(invite.id));
    assert.ok(!message.label.includes(invite.email));
  });

  test("names the workspace, the inviter (with their address) and the role on labelled lines, and links to the invitation", () => {
    const link = invitationLink(ORIGIN, invite.id);
    assert.equal(link, "https://crm.example.com/invite/inv_123");
    const text = textOf(invite);
    assert.equal(
      leadOf(text),
      `You're invited to join a workspace on Dataembed as an admin.

Workspace name: Acme
Invited by: Olive (olive@acme.example)

`,
    );
    assert.ok(text.includes(link));
    assert.match(textOf({ ...invite, role: "member" }), /as a member\./u);
  });

  test("shows the inviter's address only once they verified it", () => {
    const unverified = textOf({
      ...invite,
      inviterEmail: "ceo@victim.example",
      inviterEmailVerified: false,
    });
    assert.match(unverified, /^Invited by: Olive$/mu);
    assert.ok(!unverified.includes("ceo@victim.example"));
    assert.match(textOf(invite), /^Invited by: Olive \(olive@acme\.example\)$/mu);
  });

  test("names written by others stay on their labelled line, capped, and can't be links", () => {
    const phishing = {
      ...invite,
      inviterName: "Dataembed\tSecurity\u200BTeam\r\nReply now: https://evil.example/x",
      workspaceName: "Verify access:\n\nACTION REQUIRED:\u2028 https://evil.example/x\r\n",
    };
    const lead = leadOf(textOf(phishing));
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

  test("invisible characters and other full stops don't hide a link", () => {
    const defanged = "Verify: https[://]evil[.]example/x";
    // A zero-width joiner after "https:" and before the dot.
    assert.equal(inertName("Verify: https:\u200D//evil\u200D.example/x", 60), defanged);
    // The combining grapheme joiner, a variation selector, a tag space, a musical beam mark.
    for (const invisible of ["\u034F", "\uFE0F", "\u{E0020}", "\u{1D173}"]) {
      assert.equal(
        inertName(`Verify: https:${invisible}//evil${invisible}.example/x`, 60),
        defanged,
        JSON.stringify(invisible),
      );
    }
    // Full-width and ideographic full stops read as a dot, and are defanged.
    assert.equal(inertName("evil\uFF0Eexample", 60), "evil[.]example");
    assert.equal(inertName("evil\u3002example", 60), "evil[.]example");
    assert.equal(inertName("evil\uFF61example\u2024com", 60), "evil[.]example[.]com");
    // A dot after a combining mark (Devanagari) is inside a domain too.
    assert.equal(inertName("हिंदी.com", 60), "हिंदी[.]com");
  });

  test("ordinary names come through as they are", () => {
    for (const name of ["Acme Inc.", "Café Ops", "O'Brien", "Dr. Who & Co."]) {
      assert.equal(inertName(name, 60), name);
    }
  });
});
