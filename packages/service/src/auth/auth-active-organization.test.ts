import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";

import { getAuth } from "./auth";

/**
 * The dashboard routes off `session.activeOrganizationId`, so a session without
 * one strands the user. better-auth runs `user.create.after` only once the
 * sign-up transaction commits — after the session row exists — so the personal
 * organization and the first session are created in an order no mock would
 * reproduce. This needs a real database: set TEST_POSTGRES_URL to a disposable
 * Postgres with the schema pushed.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const organizationsOf = async (token: string | null) => {
  const session = await db.query.session.findFirst({ where: { token: token ?? "" } });
  assert.ok(session);
  const membership = await db.query.member.findFirst({ where: { userId: session.userId } });
  assert.ok(membership);
  return { active: session.activeOrganizationId, personal: membership.organizationId };
};

describe("active organization", { skip }, () => {
  after(async () => {
    await db.$client.end();
  });

  const credentials = {
    email: `${randomUUID()}@example.com`,
    password: randomUUID(),
  };

  test("is the personal organization on the sign-up session", async () => {
    const { token } = await getAuth().api.signUpEmail({ body: { ...credentials, name: "Ada" } });
    const { active, personal } = await organizationsOf(token);
    assert.equal(active, personal);
  });

  test("is the personal organization on a sign-in session", async () => {
    const { token } = await getAuth().api.signInEmail({ body: credentials });
    const { active, personal } = await organizationsOf(token);
    assert.equal(active, personal);
  });
});
