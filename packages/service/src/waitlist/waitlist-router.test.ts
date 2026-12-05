import "../testing/invite-only-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { runInOrder } from "@repo/contract/run-in-order";
import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { waitlist } from "@repo/db/drizzle-schema";
import { rateLimits, users } from "@repo/db/drizzle-schema-auth";

import { OPERATOR_REFUSALS } from "../auth/operators.ts";
import { env } from "../env.ts";
import { RATE_LIMITS, rateLimitKey } from "../rate-limit.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { checkNameOf, violatesCheck } from "../testing/errors.ts";
import { routerClientFor } from "../testing/router-client.ts";
import { fakeSession } from "../testing/session.ts";
import { newClientIp, testClientAddress } from "../testing/test-client.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { approveAddress, joinWaitlist } from "./waitlist.ts";

const ADDRESSES = { join: newClientIp(), limited: newClientIp(), other: newClientIp() };

const counterOf = (ip: string) =>
  rateLimitKey(RATE_LIMITS.waitlistJoin, { address: testClientAddress(ip) });

const visitor = (ip: string) =>
  routerClientFor({ kind: "anonymous" }, new Headers({ "x-forwarded-for": ip }));

const signedInAs = (userId: string, email: string, emailVerified: boolean) => {
  const session = fakeSession({ userId });

  return routerClientFor({
    kind: "user",
    session: { ...session, user: { ...session.user, email, emailVerified } },
  });
};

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

  const listed = async () => {
    const { entries } = await operator().waitlist.list({});

    return entries.filter((entry) => addresses.includes(entry.email));
  };

  before(async () => {
    await db.delete(users).where(eq(users.email, operatorEmail));
    await db
      .insert(users)
      .values({ email: operatorEmail, emailVerified: true, id: operatorId, name: "Operator" });
  });

  after(async () => {
    await db.delete(waitlist).where(inArray(waitlist.email, addresses));
    await db.delete(users).where(inArray(users.email, [operatorEmail, ...addresses]));
    await db
      .delete(rateLimits)
      .where(inArray(rateLimits.key, Object.values(ADDRESSES).map(counterOf)));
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
    assert.equal(rows[0]?.approvedAt, null);

    const letIn = newAddress();
    await approveAddress(letIn, null);
    assert.deepEqual(await client.waitlist.join({ email: letIn }), { joined: true });
    const row = await rowOf(letIn);
    assert.ok(row?.approvedAt, "it stays approved");
  });

  test("joining is limited per client address", async () => {
    const client = visitor(ADDRESSES.limited);

    await runInOrder(
      Array.from({ length: RATE_LIMITS.waitlistJoin.max }, () => newAddress()),
      async (email) => await client.waitlist.join({ email }),
    );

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

    await runInOrder(
      [
        { client: someone, message: OPERATOR_REFUSALS.unlisted },
        { client: unverified, message: OPERATOR_REFUSALS.unverified },
      ],
      async ({ client, message }) => {
        await assert.rejects(client.waitlist.list({}), { code: "FORBIDDEN", message });
        await assert.rejects(client.waitlist.approve({ email }), { code: "FORBIDDEN", message });
      },
    );

    assert.equal(await rowOf(email), undefined);
  });

  test("lists those waiting, oldest first, then those let in, latest first", async () => {
    const [first, second, early, late] = [newAddress(), newAddress(), newAddress(), newAddress()];
    await joinWaitlist(first);
    await joinWaitlist(second);
    await approveAddress(early, null);
    await approveAddress(late, null);
    await db.insert(users).values({ email: late, id: randomUUID(), name: "Signed Up" });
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

  test("an address is let in by someone only once it says when", async () => {
    await assert.rejects(
      db.insert(waitlist).values({ approvedByUserId: operatorId, email: newAddress() }),
      violatesCheck(checkNameOf(waitlist, "approved")),
    );
  });

  test("letting in approves an address, or adds it approved, and emails it the first time only", async (t) => {
    t.mock.method(console, "log", () => {});
    const waiting = newAddress();
    await joinWaitlist(waiting);
    const first = await operator().waitlist.approve({ email: waiting.toUpperCase() });
    assert.equal(first.entry.email, waiting);
    assert.deepEqual(first.outcome, { emailDelivery: "logged", kind: "approved" });
    const row = await rowOf(waiting);
    assert.equal(row?.approvedByUserId, operatorId);

    assert.deepEqual(await operator().waitlist.approve({ email: waiting }), {
      entry: first.entry,
      outcome: { kind: "already_approved" },
    });

    const unseen = newAddress();
    const added = await operator().waitlist.approve({ email: unseen });
    assert.deepEqual(added.outcome, { emailDelivery: "logged", kind: "approved" });
    const entries = await listed();
    assert.ok(entries.some(({ email, status }) => email === unseen && status === "approved"));
  });
});
