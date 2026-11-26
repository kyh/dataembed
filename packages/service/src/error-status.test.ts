import assert from "node:assert/strict";
import { test } from "node:test";

import { ORPCError, os } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";

import { ERROR_STATUS_MAP, errorStatusOf } from "./error-status";

const statusAnswered = async (thrown: Error) => {
  const failing = os.handler(() => {
    throw thrown;
  });

  const handler = new RPCHandler({ failing }, { errorStatusMap: ERROR_STATUS_MAP });

  const { response } = await handler.handle(
    new Request("http://localhost/failing", { body: "{}", method: "POST" }),
  );

  assert.ok(response, "the handler answers");

  return response.status;
};

test("an error's status is what a handler answers it with, for a code outside the map too", async () => {
  const thrown = [
    ...Object.keys(ERROR_STATUS_MAP).map((code) => new ORPCError(code)),
    new ORPCError("SQL_ERROR"),
    new Error("Not ours to name."),
  ];

  for (const error of thrown) {
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    assert.equal(errorStatusOf(error), await statusAnswered(error), error.message);
  }
});
