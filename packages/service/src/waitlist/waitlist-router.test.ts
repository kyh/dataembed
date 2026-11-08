// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/invite-only-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { waitlist } from "@repo/db/drizzle-schema";
import { rateLimit, user } from "@repo/db/drizzle-schema-auth";

import { OPERATOR_REFUSALS } from "../auth/operators";
import { env } from "../env";
import { RATE_LIMITS } from "../rate-limit";
import { dbSuiteSkip } from "../testing/db-suite";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import { closeTestPools } from "../testing/workspace-fixture";
import { APPROVAL_EMAIL_SUBJECT, approveAddress, joinWaitlist } from "./waitlist";

/**
 * The waitlist through the router: anyone joins, limited per client address and told the same
 * whatever was there; only operators, signed in with their address verified, read it and let
 * people in, and the first approval of an address emails it.
 */

/** Client addresses of this file's calls, one per test (their counters are removed after). */
const ADDRESSES = { join: "198.51.100.21", limited: "198.51.100.22", other: "198.51.100.23" };

const counterOf = (ip: string) => `ip:${ip}|${RATE_LIMITS.waitlistJoin.id}`;

/** Someone not signed in, calling from `ip`. */
const visitor = (ip: string) =>
  routerClientFor({ kind: "anonymous" }, new Headers({ "x-forwarded-for": ip }));

/** A signed-in person with this address. */
const signedInAs = (userId: string, email: string, emailVerified: boolean) => {
  const session = fakeSession({ userId });
  return routerClientFor({
    kind: "session",
    session: { ...session, user: { ...session.user, email, emailVerified } },
  });
};

/** The database refused a row for breaking `waitlist_approved_at_check`. */
const breaksCheck = (error: Error) =>
  error.cause instanceof Error && error.cause.message.includes("waitlist_approved_at_check");

const rowOf = async (email: string) => {
  const [row] = await db.select().from(waitlist).where(eq(waitlist.email, email));
  return row;
};

describe("the waitlist", { skip: dbSuiteSkip }, () => {
  const addresses: string[] = [];
  const operatorId = randomUUID();
  const [, operatorEmail = ""] = env.OPERATOR_EMAILS;

  const newAddress = () => {
    const address = `${randomUUID()}@example.com`;
    addresses.push(address);
    return address;
  };

  const operator = () => signedInAs(operatorId, operatorEmail, true);

  /** This file's entries in what the operator reads, in its order. */
  const listed = async () => {
    const { entries } = await operator().waitlist.list({});
    return entries.filter((entry) => addresses.includes(entry.email));
  };

  before(async () => {
    await db.delete(user).where(eq(user.email, operatorEmail));
    await db
      .insert(user)
      .values({ email: operatorEmail, emailVerified: true, id: operatorId, name: "Operator" });
  });

  after(async () => {
    await db.delete(waitlist).where(inArray(waitlist.email, addresses));
    await db.delete(user).where(inArray(user.email, [operatorEmail, ...addresses]));
    await db
      .delete(rateLimit)
      .where(inArray(rateLimit.key, Object.values(ADDRESSES).map(counterOf)));
    await closeTestPools();
  });

  test("anyone joins, once per address, and hears the same whatever was there", async () => {
    const client = visitor(ADDRESSES.join);
    const address = newAddress();
    assert.deepEqual(await client.waitlist.join({ email: ` ${address.toUpperCase()} ` }), {
      joined: true,
    });
    assert.deepEqual(await client.waitlist.join({ email: address }), { joined: true });
    const rows = await db.select().from(waitlist).where(eq(waitlist.email, address));
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.status, "pending");

    const letIn = newAddress();
    await approveAddress(letIn, null);
    assert.deepEqual(await client.waitlist.join({ email: letIn }), { joined: true });
    const row = await rowOf(letIn);
    assert.equal(row?.status, "approved");
  });

  test("joining is limited per client address", async () => {
    const client = visitor(ADDRESSES.limited);
    for (let call = 0; call < RATE_LIMITS.waitlistJoin.max; call += 1) {
      await client.waitlist.join({ email: newAddress() });
    }
    await assert.rejects(client.waitlist.join({ email: newAddress() }), {
      code: "TOO_MANY_REQUESTS",
      message: RATE_LIMITS.waitlistJoin.message,
    });
    await visitor(ADDRESSES.other).waitlist.join({ email: newAddress() });
  });

  test("only an operator with a verified address reads it and lets people in", async () => {
    const email = newAddress();
    const anonymous = visitor(ADDRESSES.other);
    await assert.rejects(anonymous.waitlist.list({}), { code: "UNAUTHORIZED" });
    await assert.rejects(anonymous.waitlist.approve({ email }), { code: "UNAUTHORIZED" });
    const someone = signedInAs(randomUUID(), `${randomUUID()}@example.com`, true);
    const unverified = signedInAs(operatorId, operatorEmail.toUpperCase(), false);
    for (const { client, message } of [
      { client: someone, message: OPERATOR_REFUSALS.unlisted },
      { client: unverified, message: OPERATOR_REFUSALS.unverified },
    ]) {
      await assert.rejects(client.waitlist.list({}), { code: "FORBIDDEN", message });
      await assert.rejects(client.waitlist.approve({ email }), { code: "FORBIDDEN", message });
    }
    assert.equal(await rowOf(email), undefined);
  });

  test("an entry is approved exactly when it says when", async () => {
    await assert.rejects(
      db.insert(waitlist).values({ email: newAddress(), status: "approved" }),
      breaksCheck,
    );
    await assert.rejects(
      db.insert(waitlist).values({ approvedAt: new Date(), email: newAddress() }),
      breaksCheck,
    );
  });

  test("lists those waiting, oldest first, then those let in, latest first", async () => {
    const [first, second, early, late] = [newAddress(), newAddress(), newAddress(), newAddress()];
    await joinWaitlist(first);
    await joinWaitlist(second);
    await approveAddress(early, null);
    await approveAddress(late, null);
    await db.insert(user).values({ email: late, id: randomUUID(), name: "Signed Up" });
    const entries = await listed();
    const summary = entries
      .filter((entry) => [first, second, early, late].includes(entry.email))
      .map((entry) => [entry.email, entry.status, entry.signedUp]);
    assert.deepEqual(summary, [
      [first, "pending", false],
      [second, "pending", false],
      [late, "approved", true],
      [early, "approved", false],
    ]);
  });

  test("letting in approves an address, or adds it approved, and emails it the first time only", async (t) => {
    const logged = t.mock.method(console, "log", () => {});
    const sent = (to: string) =>
      logged.mock.calls.filter(({ arguments: [line] }) => String(line).includes(to)).length;
    const subjects = () =>
      logged.mock.calls.filter(({ arguments: [line] }) =>
        String(line).includes(APPROVAL_EMAIL_SUBJECT),
      ).length;

    const waiting = newAddress();
    await joinWaitlist(waiting);
    const { entry } = await operator().waitlist.approve({ email: waiting.toUpperCase() });
    assert.equal(entry.email, waiting);
    assert.equal(entry.status, "approved");
    assert.equal(subjects(), 1);
    assert.ok(sent(waiting) > 0);
    const row = await rowOf(waiting);
    assert.equal(row?.approvedBy, operatorId);

    const again = await operator().waitlist.approve({ email: waiting });
    assert.deepEqual(again.entry, entry);
    assert.equal(subjects(), 1);

    const unseen = newAddress();
    const added = await operator().waitlist.approve({ email: unseen });
    assert.equal(added.entry.status, "approved");
    assert.equal(subjects(), 2);
    const entries = await listed();
    assert.ok(entries.some(({ email, status }) => email === unseen && status === "approved"));
  });
});
