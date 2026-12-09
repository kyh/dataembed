import assert from "node:assert/strict";
import { test } from "node:test";

import { ORPCError, os } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { runInOrder } from "@repo/contract/run-in-order";

import { ERROR_STATUSES, errorStatusOf } from "./error-status.ts";

const statusAnswered = async (thrown: Error) => {
  const failing = os.handler(() => {
    throw thrown;
  });

  const handler = new RPCHandler({ failing }, { errorStatuses: ERROR_STATUSES });

  const { response } = await handler.handle(
    new Request("http://localhost/failing", { body: "{}", method: "POST" }),
  );

  assert.ok(response, "the handler answers");

  return response.status;
};

test("an error's status is what a handler answers it with, for a code outside the map too", async () => {
  const thrown = [
    ...Object.keys(ERROR_STATUSES).map((code) => new ORPCError(code)),
    new ORPCError("SQL_ERROR"),
    new Error("Not ours to name."),
  ];

  await runInOrder(thrown, async (error) => {
    assert.equal(errorStatusOf(error), await statusAnswered(error), error.message);
  });
});
