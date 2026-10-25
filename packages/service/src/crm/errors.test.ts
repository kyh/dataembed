import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { organization } from "@repo/db/drizzle-schema-auth";
import postgres from "postgres";

import { DataSourceError } from "../datasource/errors";
import { closeTestPools } from "../testing/workspace-fixture";
import { isUniqueViolation, toClientError } from "./errors";

/** Unique violations are recognized however they arrive: raw, wrapped by drizzle or the adapter. */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

describe("unique violations", { skip }, () => {
  after(async () => {
    await closeTestPools();
  });

  test("are recognized raw, wrapped by drizzle, and wrapped by the adapter", async () => {
    const slug = `unique-${randomUUID()}`;
    const row = { createdAt: new Date(), name: "Twice", slug };
    await db.insert(organization).values({ ...row, id: randomUUID() });
    try {
      const failure = await db
        .insert(organization)
        .values({ ...row, id: randomUUID() })
        .then(
          () => null,
          (error: Error) => error,
        );
      assert.ok(failure);
      assert.equal(isUniqueViolation(failure), true);
      assert.ok(failure.cause instanceof postgres.PostgresError);
      assert.equal(isUniqueViolation(failure.cause), true);
      const wrapped = new DataSourceError("constraint", "Already taken.", { cause: failure.cause });
      assert.equal(isUniqueViolation(wrapped), true);
      const client = toClientError(wrapped);
      assert.ok(client instanceof Error && "code" in client);
      assert.equal(client.code, "CONFLICT");
      assert.equal(isUniqueViolation(new Error("other")), false);
      assert.equal(isUniqueViolation("23505"), false);
    } finally {
      await db.delete(organization).where(eq(organization.slug, slug));
    }
  });
});
