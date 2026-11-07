// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { user } from "@repo/db/drizzle-schema-auth";

import { dbSuiteSkip } from "../testing/db-suite";
import { authFetch } from "../testing/oauth";
import type { SignedUpPerson } from "../testing/people";
import { removePeople, sessionOf, signIn, signUp } from "../testing/people";
import { closeTestPools } from "../testing/workspace-fixture";
import { DISABLED_ADMIN_PATHS } from "./auth";

/**
 * The admin plugin's endpoints are off, for a global admin too: nobody reads another person's
 * workspace by impersonating them, as the Privacy Policy says. Its ban still holds.
 */
describe("the admin plugin", { skip: dbSuiteSkip }, () => {
  const people: SignedUpPerson[] = [];

  const newPerson = async (name: string) => {
    const person = await signUp(name);
    people.push(person);
    return person;
  };

  after(async () => {
    await removePeople(people.map((person) => person.id));
    await closeTestPools();
  });

  test("answers 404 on every endpoint, to a global admin too", async () => {
    const operator = await newPerson("Operator");
    const target = await newPerson("Target");
    await db.update(user).set({ role: "admin" }).where(eq(user.id, operator.id));

    assert.ok(DISABLED_ADMIN_PATHS.includes("/admin/impersonate-user"));
    assert.ok(DISABLED_ADMIN_PATHS.includes("/admin/list-users"));
    const cookie = operator.headers.get("cookie") ?? "";
    for (const path of DISABLED_ADMIN_PATHS) {
      const posted = await authFetch(path, {
        body: JSON.stringify({ role: "admin", userId: target.id }),
        headers: { "content-type": "application/json", cookie },
        method: "POST",
      });
      assert.equal(posted.status, 404, `POST ${path}`);
      const read = await authFetch(`${path}?id=${target.id}`, { headers: { cookie } });
      assert.equal(read.status, 404, `GET ${path}`);
    }
    const { user: stillOperator } = await sessionOf(operator);
    assert.equal(stillOperator.id, operator.id);
  });

  test("still refuses a banned person a session", async () => {
    const banned = await newPerson("Banned");
    await db.update(user).set({ banned: true }).where(eq(user.id, banned.id));
    await assert.rejects(signIn(banned), /failed with 403/u);
  });
});
