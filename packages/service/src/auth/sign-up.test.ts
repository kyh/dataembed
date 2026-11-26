import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";
import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { users, workspaces } from "@repo/db/drizzle-schema-auth";
import { APIError } from "better-auth/api";

import { newValueOf, REFUSE_FOR_GOOD, withTrigger } from "../testing/app-trigger";
import { dbSuiteSkip } from "../testing/db-suite";
import type { SignedUpPerson } from "../testing/people";
import { asPerson, cookieOf, removePeople, sessionOf, signIn, signUp } from "../testing/people";
import { closeTestPools } from "../testing/workspace.fixture";
import { landingWorkspace } from "../workspace/resolve-workspace";
import { createAuth, getAuth } from "./auth";

const refusingWorkspaces = async <T>(prefix: string, work: () => Promise<T>) =>
  await withTrigger(
    workspaces,
    { body: REFUSE_FOR_GOOD, when: `${newValueOf(workspaces.name)} LIKE '${prefix}%'` },
    work,
  );

describe("sign-up", { skip: dbSuiteSkip }, () => {
  const people: SignedUpPerson[] = [];
  const addresses: string[] = [];

  const newPerson = async (name: string) => {
    const person = await signUp(name);
    people.push(person);

    return person;
  };

  after(async () => {
    const strays =
      addresses.length > 0
        ? await db.select({ id: users.id }).from(users).where(inArray(users.email, addresses))
        : [];

    await removePeople([...people.map((person) => person.id), ...strays.map((row) => row.id)]);
    await closeTestPools();
  });

  test("makes the person's own workspace, owned by them and empty, where the app opens", async () => {
    const person = await newPerson("Ada Lovelace");

    const workspace = await db.query.workspaces.findFirst({
      where: { id: person.workspaceId },
    });

    assert.equal(workspace?.name, "Ada Lovelace's workspace");
    assert.match(workspace?.slug ?? "", /^ada-lovelace-s-workspace-[0-9a-z]{6}$/u);
    assert.ok(isWorkspaceSlug(person.slug));
    const membership = await db.query.members.findFirst({ where: { userId: person.id } });
    assert.equal(membership?.role, "owner");
    assert.equal(await landingWorkspace(await sessionOf(person)), person.slug);
    const { objects } = await asPerson(person).objects.list({ workspace: person.slug });
    assert.deepEqual(objects, [], "nothing is connected until the person connects it");
  });

  test("the app opens the workspace used last while the person belongs to it, else the oldest", async () => {
    const person = await newPerson("Grace Hopper");
    const { workspace: second } = await asPerson(person).workspaces.create({ name: "Second" });
    assert.equal(await landingWorkspace(await sessionOf(person)), person.slug);
    await asPerson(person).workspaces.get({ workspace: second.slug });
    assert.equal(await landingWorkspace(await sessionOf(person)), second.slug);
    const again = await signIn(person);
    assert.equal(await landingWorkspace(await sessionOf(again)), person.slug);
    await asPerson(person).workspaces.delete({ confirmName: "Second", workspace: second.slug });
    assert.equal(await landingWorkspace(await sessionOf(person)), person.slug);
  });

  test("a sign-up whose workspace can't be made still signs the person in, with none to open", async (context) => {
    const logged = context.mock.method(console, "error", () => {});
    const name = `Unlucky ${randomBytes(4).toString("hex")}`;
    const email = `${randomUUID()}@example.com`;
    addresses.push(email);

    const response = await refusingWorkspaces(
      name,
      async () =>
        await getAuth().api.signUpEmail({
          asResponse: true,
          body: { email, name, password: "password123" },
        }),
    );

    assert.equal(response.status, 200);
    assert.equal(logged.mock.callCount(), 1, "the failure is logged");
    const session = await sessionOf({ headers: cookieOf(response) });
    const none = await db.query.members.findFirst({ where: { userId: session.user.id } });
    assert.equal(none, undefined, "no workspace was made at sign-up");
    assert.equal(await landingWorkspace(session), null);
  });

  test("where email goes out, a password sign-up has no session until its address is verified, so it can take no invitation", async () => {
    const verifying = createAuth({ verifyAddresses: true });
    const email = `${randomUUID()}@example.com`;
    addresses.push(email);
    const body = { email, name: "Mallory", password: "password123" };
    const signedUp = await verifying.api.signUpEmail({ body: { ...body, callbackURL: "/" } });
    assert.equal(signedUp.token, null, "no session at sign-up");
    await assert.rejects(
      verifying.api.signInEmail({ body }),
      (error) => error instanceof APIError && error.body?.code === "EMAIL_NOT_VERIFIED",
    );
    const again = await verifying.api.signUpEmail({ body });
    assert.equal(again.token, null, "signing up again says nothing about the address");
    await db.update(users).set({ emailVerified: true }).where(eq(users.email, email));
    const signedIn = await verifying.api.signInEmail({ body });
    assert.ok(signedIn.token, "verified, it signs in");
  });

  test("a very long or multi-line name still signs up, cut to fit", async () => {
    const person = await newPerson(`Bartholomew\n${"Q".repeat(200)}`);
    const stored = await db.query.users.findFirst({ where: { id: person.id } });
    assert.ok(stored);
    assert.ok(stored.name.length <= 80, `${stored.name.length} characters`);
    assert.ok(stored.name.startsWith("Bartholomew QQQ") && stored.name.endsWith("…"));

    const workspace = await db.query.workspaces.findFirst({
      where: { id: person.workspaceId },
    });

    assert.ok(workspace);
    assert.ok(workspace.name.length <= 60, workspace.name);
    assert.ok(workspace.name.endsWith("…'s workspace"), workspace.name);
    await getAuth().api.updateUser({
      body: { name: `Bart\r\n${"Z".repeat(100)}` },
      headers: person.headers,
    });
    const renamed = await db.query.users.findFirst({ where: { id: person.id } });
    assert.ok(renamed && renamed.name.length <= 80 && renamed.name.startsWith("Bart ZZZ"));
  });

  test("a person's name has something visible in it", async () => {
    const blank = await newPerson("‍️");
    const stored = await db.query.users.findFirst({ where: { id: blank.id } });
    assert.equal(stored?.name, blank.email.slice(0, blank.email.indexOf("@")));

    const workspace = await db.query.workspaces.findFirst({
      where: { id: blank.workspaceId },
    });

    assert.equal(workspace?.name, `${stored?.name}'s workspace`);
    await assert.rejects(
      getAuth().api.updateUser({ body: { name: "\u{E0041}‍" }, headers: blank.headers }),
      { message: /at least one visible character/u, status: "BAD_REQUEST" },
    );
    await getAuth().api.updateUser({ body: { name: "Dev 👩‍💻" }, headers: blank.headers });
    const renamed = await db.query.users.findFirst({ where: { id: blank.id } });
    assert.equal(renamed?.name, "Dev 👩‍💻");
  });
});
