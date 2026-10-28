// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";

import type { SignedUpPerson } from "../testing/people";
import { signUp } from "../testing/people";
import { closeTestPools } from "../testing/workspace-fixture";
import { getAuth } from "./auth";

/**
 * Sign-up makes the person's own workspace, named after them, and keeps names to one line with
 * something visible in them, through better-auth's own sign-up and profile endpoints.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

/** An error better-auth's API threw, with this HTTP status name and a message matching. */
const refusedWith = (status: string, message: RegExp) => (error: Error) =>
  "status" in error && error.status === status && message.test(error.message);

describe("sign-up", { skip }, () => {
  const people: SignedUpPerson[] = [];

  const newPerson = async (name: string) => {
    const person = await signUp(name);
    people.push(person);
    return person;
  };

  after(async () => {
    const userIds = people.map((person) => person.id);
    const memberships = await db
      .select({ organizationId: member.organizationId })
      .from(member)
      .where(inArray(member.userId, userIds));
    if (memberships.length > 0) {
      await db.delete(organization).where(
        inArray(
          organization.id,
          memberships.map((row) => row.organizationId),
        ),
      );
    }
    await db.delete(user).where(inArray(user.id, userIds));
    await closeTestPools();
  });

  test("makes the person's own workspace, owned by them and open in their session", async () => {
    const person = await newPerson("Ada Lovelace");
    const workspace = await db.query.organization.findFirst({
      where: { id: person.organizationId },
    });
    assert.equal(workspace?.name, "Ada Lovelace's workspace");
    assert.match(workspace?.slug ?? "", /^ada-lovelace-s-workspace-[0-9a-z]{6}$/u);
    const membership = await db.query.member.findFirst({ where: { userId: person.id } });
    assert.equal(membership?.role, "owner");
    const session = await getAuth().api.getSession({
      headers: person.headers,
      query: { disableCookieCache: true },
    });
    assert.equal(
      session && "activeOrganizationId" in session.session
        ? session.session.activeOrganizationId
        : null,
      person.organizationId,
    );
  });

  test("a very long or multi-line name still signs up, cut to fit", async () => {
    const person = await newPerson(`Bartholomew\n${"Q".repeat(200)}`);
    const stored = await db.query.user.findFirst({ where: { id: person.id } });
    assert.ok(stored);
    assert.ok(stored.name.length <= 80, `${stored.name.length} characters`);
    assert.ok(stored.name.startsWith("Bartholomew QQQ") && stored.name.endsWith("…"));
    const workspace = await db.query.organization.findFirst({
      where: { id: person.organizationId },
    });
    assert.ok(workspace);
    assert.ok(workspace.name.length <= 60, workspace.name);
    assert.ok(workspace.name.endsWith("…'s workspace"), workspace.name);
    // Renaming oneself is cut the same way.
    await getAuth().api.updateUser({
      body: { name: `Bart\r\n${"Z".repeat(100)}` },
      headers: person.headers,
    });
    const renamed = await db.query.user.findFirst({ where: { id: person.id } });
    assert.ok(renamed && renamed.name.length <= 80 && renamed.name.startsWith("Bart ZZZ"));
  });

  test("a person's name has something visible in it", async () => {
    // Signing up with a blank name takes the address's local part instead.
    const blank = await newPerson("‍️");
    const stored = await db.query.user.findFirst({ where: { id: blank.id } });
    assert.equal(stored?.name, blank.email.slice(0, blank.email.indexOf("@")));
    const workspace = await db.query.organization.findFirst({
      where: { id: blank.organizationId },
    });
    assert.equal(workspace?.name, `${stored?.name}'s workspace`);
    // Renaming oneself to a blank name is refused; a name with a joiner in it isn't.
    await assert.rejects(
      getAuth().api.updateUser({ body: { name: "\u{E0041}‍" }, headers: blank.headers }),
      refusedWith("BAD_REQUEST", /at least one visible character/u),
    );
    await getAuth().api.updateUser({ body: { name: "Dev 👩‍💻" }, headers: blank.headers });
    const renamed = await db.query.user.findFirst({ where: { id: blank.id } });
    assert.equal(renamed?.name, "Dev 👩‍💻");
  });
});
