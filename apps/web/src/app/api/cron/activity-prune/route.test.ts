import assert from "node:assert/strict";
import { describe, test } from "node:test";

import * as route from "./route.ts";

const url = "http://localhost:3000/api/cron/activity-prune";

describe("activity prune cron", () => {
  test("refuses a call without the cron's bearer", async () => {
    const response = await route.GET(new Request(url));
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      code: "UNAUTHORIZED",
      defined: false,
      message: "Only the scheduled job may call this.",
    });
  });

  test("refuses a bearer that isn't the secret", async () => {
    const response = await route.GET(
      new Request(url, { headers: { authorization: "Bearer guessed" } }),
    );

    assert.equal(response.status, 401);
  });
});
