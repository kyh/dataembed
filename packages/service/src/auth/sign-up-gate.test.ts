import "../testing/invite-only-env.ts";

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";
import { inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { waitlist } from "@repo/db/drizzle-schema";
import { invitations, users } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { env } from "../env.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { inheritedEnv } from "../testing/env.ts";
import { newGitHubPerson, signInWithGitHub } from "../testing/github.ts";
import { removePeople, signInWithCode } from "../testing/people.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { approveAddress, joinWaitlist } from "../waitlist/waitlist.ts";
import { getAuth } from "./auth.ts";
import { operatorStanding } from "./operators.ts";
import {
  SIGN_UP_GATE,
  SIGN_UP_NOT_APPROVED_MESSAGE,
  signUpAllowed,
  signUpGateOf,
} from "./sign-up-gate.ts";

const bootLog = (settings: Record<string, string>) => {
  const { status, stderr } = spawnSync(
    process.execPath,
    ["--input-type=module", "--eval", 'await import("./auth.ts"); process.exit();'],
    { cwd: import.meta.dirname, encoding: "utf-8", env: { ...inheritedEnv(), ...settings } },
  );

  assert.equal(status, 0, stderr);

  return stderr;
};

const UNLISTED_ON_VERCEL = "OPERATOR_EMAILS is unset";

const refusalSchema = z.object({ code: z.string(), message: z.string() });

const accountsOf = async (emails: readonly string[]) => {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.email, [...emails]));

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

  test("a server on Vercel with no operator listed says so when it boots, and only then", () => {
    const unlisted = bootLog({ OPERATOR_EMAILS: "", VERCEL: "1" });
    assert.ok(unlisted.includes(UNLISTED_ON_VERCEL));
    const listed = bootLog({ VERCEL: "1" });
    assert.ok(!listed.includes(UNLISTED_ON_VERCEL));
    const local = bootLog({ OPERATOR_EMAILS: "" });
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

  const invited = async (term: Pick<typeof invitations.$inferSelect, "expiresAt" | "status">) => {
    fixture ??= await createTestWorkspace("Inviter");
    const address = newAddress();
    await db.insert(invitations).values({
      ...term,
      email: address,
      id: randomUUID(),
      inviterId: fixture.userId,
      role: "member",
      workspaceId: fixture.workspaceId,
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
    assert.equal(await signUpAllowed(newAddress(), { kind: "open" }), true);
  });

  test("a workspace's invitation lets its address in while it is pending and unexpired", async () => {
    const tomorrow = new Date(Date.now() + 86_400_000);
    const pending = await invited({ expiresAt: tomorrow, status: "pending" });
    assert.equal(await signUpAllowed(pending.toUpperCase()), true);
    const expired = await invited({ expiresAt: new Date(Date.now() - 1000), status: "pending" });
    assert.equal(await signUpAllowed(expired), false);
    const declined = await invited({ expiresAt: tomorrow, status: "declined" });
    assert.equal(await signUpAllowed(declined), false);
  });

  test("better-auth refuses anyone else, before a code goes out, with one anyway, or with GitHub, and makes no account", async (t) => {
    const address = newAddress();

    await assert.rejects(
      getAuth().api.sendVerificationOTP({ body: { email: address, type: "sign-in" } }),
      (error) =>
        refusalSchema.safeParse(error instanceof Error && "body" in error ? error.body : null).data
          ?.code === SIGN_UP_NOT_APPROVED,
    );

    const response = await signInWithCode(address, "Turned Away");
    assert.equal(response.status, 403);
    assert.deepEqual(refusalSchema.parse(await response.json()), {
      code: SIGN_UP_NOT_APPROVED,
      message: SIGN_UP_NOT_APPROVED_MESSAGE,
    });

    const github = newGitHubPerson("Turned Away Too", newAddress());
    const back = await signInWithGitHub(t, github, `gho_${randomUUID()}`);
    assert.equal(back.status, 302);
    const landing = new URL(back.headers.get("location") ?? "", "http://localhost");
    assert.equal(landing.pathname, "/auth/register");
    assert.equal(landing.searchParams.get("error"), SIGN_UP_NOT_APPROVED);
    assert.deepEqual(await accountsOf([address, github.email]), []);
  });

  test("an address let in gets its code and signs up; an account gets its code however the gate stands", async () => {
    const address = newAddress();
    await approveAddress(address, null);
    await getAuth().api.sendVerificationOTP({ body: { email: address, type: "sign-in" } });
    const response = await signInWithCode(address, "Let In");
    assert.equal(response.status, 200);
    const accounts = await accountsOf([address]);
    assert.equal(accounts.length, 1);
    await db.delete(waitlist).where(inArray(waitlist.email, [address]));
    assert.equal(await signUpAllowed(address), false);
    await getAuth().api.sendVerificationOTP({ body: { email: address, type: "sign-in" } });
  });
});
