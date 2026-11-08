// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/invite-only-env";

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";
import { promisify } from "node:util";

import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";
import { inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { waitlist } from "@repo/db/drizzle-schema";
import { invitation, user } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { env } from "../env";
import { dbSuiteSkip } from "../testing/db-suite";
import { newGitHubPerson, signInWithGitHub } from "../testing/github";
import { removePeople } from "../testing/people";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { approveAddress, joinWaitlist } from "../waitlist/waitlist";
import { getAuth } from "./auth";
import { operatorStanding } from "./operators";
import {
  SIGN_UP_GATE,
  SIGN_UP_NOT_APPROVED_MESSAGE,
  signUpAllowed,
  signUpGateOf,
} from "./sign-up-gate";

/**
 * Invite-only sign-up: when the gate is on, who gets past it (operators, addresses let in from
 * the waitlist, addresses with a pending invitation), and that better-auth refuses everyone else
 * with a password or with GitHub alike, making no account. This file's environment lists
 * operators, so the deployment's own gate is on.
 */

const run = promisify(execFile);

/** What a server's first load of auth logs, with these settings over this file's. */
const bootLog = async (settings: Record<string, string>) => {
  const { stderr } = await run(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      'await import("./auth.ts"); process.exit();',
    ],
    { cwd: import.meta.dirname, env: { ...process.env, ...settings } },
  );
  return stderr;
};

const UNLISTED_ON_VERCEL = "OPERATOR_EMAILS is unset";

const refusalSchema = z.object({ code: z.string(), message: z.string() });

/** The ids of the accounts made with these addresses. */
const accountsOf = async (emails: readonly string[]) => {
  const rows = await db
    .select({ id: user.id })
    .from(user)
    .where(inArray(user.email, [...emails]));
  return rows.map((row) => row.id);
};

describe("the sign-up gate", () => {
  test("open while no operator is listed, but on Vercel; invite-only once one is", () => {
    const none = new Set<string>();
    assert.deepEqual(signUpGateOf({ operators: none, vercel: false }), { kind: "open" });
    assert.deepEqual(signUpGateOf({ operators: none, vercel: true }), {
      kind: "invite-only",
      operators: none,
    });
    const listed = new Set(["ada@example.com"]);
    assert.deepEqual(signUpGateOf({ operators: listed, vercel: false }), {
      kind: "invite-only",
      operators: listed,
    });
    assert.equal(SIGN_UP_GATE.kind, "invite-only");
  });

  test("a listed address is an operator's once verified, however it is written", () => {
    assert.equal(
      operatorStanding({ email: "OPERATOR@example.com", emailVerified: true }),
      "operator",
    );
    assert.equal(
      operatorStanding({ email: "operator@example.com", emailVerified: false }),
      "unverified",
    );
    assert.equal(
      operatorStanding({ email: "someone@example.com", emailVerified: true }),
      "unlisted",
    );
  });

  test("a server on Vercel with no operator listed says so when it boots, and only then", async () => {
    const unlisted = await bootLog({ OPERATOR_EMAILS: "", VERCEL: "1" });
    assert.ok(unlisted.includes(UNLISTED_ON_VERCEL));
    const listed = await bootLog({ VERCEL: "1" });
    assert.ok(!listed.includes(UNLISTED_ON_VERCEL));
    const local = await bootLog({ OPERATOR_EMAILS: "" });
    assert.ok(!local.includes(UNLISTED_ON_VERCEL));
  });
});

describe("who gets past an invite-only gate", { skip: dbSuiteSkip }, () => {
  const addresses: string[] = [];
  let fixture: TestWorkspace | undefined;

  const newAddress = () => {
    const address = `${randomUUID()}@example.com`;
    addresses.push(address);
    return address;
  };

  /** An invitation to the fixture's workspace for a new address, as `term` sets it. */
  const invited = async (term: { expiresAt: Date; status: string }) => {
    fixture ??= await createTestWorkspace("Inviter");
    const address = newAddress();
    await db.insert(invitation).values({
      ...term,
      email: address,
      id: randomUUID(),
      inviterId: fixture.userId,
      organizationId: fixture.organizationId,
      role: "member",
    });
    return address;
  };

  after(async () => {
    await removePeople(await accountsOf(addresses));
    await db.delete(waitlist).where(inArray(waitlist.email, addresses));
    await fixture?.remove();
    await closeTestPools();
  });

  test("an operator's address gets in, however it is written", async () => {
    const [operator = ""] = env.OPERATOR_EMAILS;
    assert.equal(await signUpAllowed(operator.toUpperCase()), true);
  });

  test("an address gets in once an operator let it in; waiting isn't enough", async () => {
    const address = newAddress();
    assert.equal(await signUpAllowed(address), false);
    await joinWaitlist(address);
    assert.equal(await signUpAllowed(address), false);
    await approveAddress(address, null);
    assert.equal(await signUpAllowed(address.toUpperCase()), true);
    // An open gate asks nothing.
    assert.equal(await signUpAllowed(newAddress(), { kind: "open" }), true);
  });

  test("a workspace's invitation lets its address in while it is pending and unexpired", async () => {
    const tomorrow = new Date(Date.now() + 86_400_000);
    const pending = await invited({ expiresAt: tomorrow, status: "pending" });
    assert.equal(await signUpAllowed(pending.toUpperCase()), true);
    const expired = await invited({ expiresAt: new Date(Date.now() - 1000), status: "pending" });
    assert.equal(await signUpAllowed(expired), false);
    const declined = await invited({ expiresAt: tomorrow, status: "rejected" });
    assert.equal(await signUpAllowed(declined), false);
  });

  test("better-auth refuses anyone else, with a password or with GitHub, and makes no account", async (t) => {
    const address = newAddress();
    const response = await getAuth().api.signUpEmail({
      asResponse: true,
      body: { email: address, name: "Turned Away", password: "password123" },
    });
    assert.equal(response.status, 403);
    assert.deepEqual(refusalSchema.parse(await response.json()), {
      code: SIGN_UP_NOT_APPROVED,
      message: SIGN_UP_NOT_APPROVED_MESSAGE,
    });

    // GitHub's refusal lands on the register page, which explains it.
    const github = newGitHubPerson("Turned Away Too", newAddress());
    const back = await signInWithGitHub(t, github, `gho_${randomUUID()}`);
    assert.equal(back.status, 302);
    const landing = new URL(back.headers.get("location") ?? "", "http://localhost");
    assert.equal(landing.pathname, "/auth/register");
    assert.equal(landing.searchParams.get("error"), SIGN_UP_NOT_APPROVED);
    assert.deepEqual(await accountsOf([address, github.email]), []);
  });

  test("an address let in signs up", async () => {
    const address = newAddress();
    await approveAddress(address, null);
    const response = await getAuth().api.signUpEmail({
      asResponse: true,
      body: { email: address, name: "Let In", password: "password123" },
    });
    assert.equal(response.status, 200);
    const accounts = await accountsOf([address]);
    assert.equal(accounts.length, 1);
  });
});
