// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";
import { inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { user } from "@repo/db/drizzle-schema-auth";

import { getManagedPool } from "../datasource/pool-cache";
import { alterSharedTable, REFUSE_FOR_GOOD } from "../testing/app-trigger";
import { dbSuiteSkip } from "../testing/db-suite";
import type { SignedUpPerson } from "../testing/people";
import { asPerson, cookieOf, removePeople, sessionOf, signIn, signUp } from "../testing/people";
import { closeTestPools } from "../testing/workspace-fixture";
import { landingWorkspace } from "../workspace/resolve-workspace";
import { getAuth } from "./auth";

/**
 * Sign-up makes the person's own workspace, set up and named after them (when that fails, they
 * are left to make one), the app's entry opens the workspace they used last, and names keep to
 * one line with something visible in them, through better-auth's own sign-up, sign-in and profile
 * endpoints.
 */

/**
 * Runs `work` while our database refuses to make workspaces whose name starts with `prefix`
 * (other suites' are made as usual).
 */
const refusingWorkspaces = async <T>(prefix: string, work: () => Promise<T>) => {
  const name = `test_refuse_${randomBytes(4).toString("hex")}`;
  const app = getManagedPool();
  await app.unsafe(
    `CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${REFUSE_FOR_GOOD} RETURN NEW; END $$`,
  );
  await alterSharedTable(
    `CREATE TRIGGER ${name} BEFORE INSERT ON public.organization FOR EACH ROW WHEN (NEW.name LIKE '${prefix}%') EXECUTE FUNCTION public.${name}()`,
  );
  try {
    return await work();
  } finally {
    await alterSharedTable(`DROP TRIGGER IF EXISTS ${name} ON public.organization`);
    await app.unsafe(`DROP FUNCTION IF EXISTS public.${name}()`);
  }
};

describe("sign-up", { skip: dbSuiteSkip }, () => {
  const people: SignedUpPerson[] = [];
  /** Addresses signed up without the `signUp` helper (cleaned up by address). */
  const addresses: string[] = [];

  const newPerson = async (name: string) => {
    const person = await signUp(name);
    people.push(person);
    return person;
  };

  after(async () => {
    const strays =
      addresses.length > 0
        ? await db.select({ id: user.id }).from(user).where(inArray(user.email, addresses))
        : [];
    await removePeople([...people.map((person) => person.id), ...strays.map((row) => row.id)]);
    await closeTestPools();
  });

  test("makes the person's own workspace, set up and owned by them, where the app opens", async () => {
    const person = await newPerson("Ada Lovelace");
    const workspace = await db.query.organization.findFirst({
      where: { id: person.organizationId },
    });
    assert.equal(workspace?.name, "Ada Lovelace's workspace");
    assert.match(workspace?.slug ?? "", /^ada-lovelace-s-workspace-[0-9a-z]{6}$/u);
    assert.ok(isWorkspaceSlug(person.slug));
    const membership = await db.query.member.findFirst({ where: { userId: person.id } });
    assert.equal(membership?.role, "owner");
    assert.equal(await landingWorkspace(await sessionOf(person)), person.slug);
    // Set up already: nothing waits for a first visit.
    const { objects } = await asPerson(person, person.slug).objects.list({});
    assert.deepEqual(objects.map((object) => object.slug).toSorted(), [
      "companies",
      "deals",
      "people",
    ]);
  });

  test("the app opens the workspace used last while the person belongs to it, else the oldest", async () => {
    const person = await newPerson("Grace Hopper");
    const { workspace: second } = await asPerson(person).workspace.create({ name: "Second" });
    // Creating one opens nothing by itself: the last-used workspace is the one a page names.
    assert.equal(await landingWorkspace(await sessionOf(person)), person.slug);
    await asPerson(person, second.slug).workspace.get({});
    assert.equal(await landingWorkspace(await sessionOf(person)), second.slug);
    // A new session has used none yet: the oldest membership.
    const again = await signIn(person);
    assert.equal(await landingWorkspace(await sessionOf(again)), person.slug);
    // Once the last-used one is gone, the oldest one the person still belongs to.
    await asPerson(person, second.slug).workspace.delete({ confirmName: "Second" });
    assert.equal(await landingWorkspace(await sessionOf(person)), person.slug);
  });

  test("a sign-up whose workspace can't be made still signs the person in, with none to open", async (context) => {
    const logged = context.mock.method(console, "error", () => {});
    const name = `Unlucky ${randomBytes(4).toString("hex")}`;
    const email = `${randomUUID()}@example.com`;
    addresses.push(email);
    const response = await refusingWorkspaces(name, () =>
      getAuth().api.signUpEmail({
        asResponse: true,
        body: { email, name, password: "password123" },
      }),
    );
    assert.equal(response.status, 200);
    assert.equal(logged.mock.callCount(), 1, "the failure is logged");
    const session = await sessionOf({ headers: cookieOf(response) });
    const none = await db.query.member.findFirst({ where: { userId: session.user.id } });
    assert.equal(none, undefined, "no workspace was made at sign-up");
    // The app's entry sends them to make one; nothing makes one behind their back.
    assert.equal(await landingWorkspace(session), null);
    assert.equal(
      await db.query.member.findFirst({ where: { userId: session.user.id } }),
      undefined,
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
      { message: /at least one visible character/u, status: "BAD_REQUEST" },
    );
    await getAuth().api.updateUser({ body: { name: "Dev 👩‍💻" }, headers: blank.headers });
    const renamed = await db.query.user.findFirst({ where: { id: blank.id } });
    assert.equal(renamed?.name, "Dev 👩‍💻");
  });
});
