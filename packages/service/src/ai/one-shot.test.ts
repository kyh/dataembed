import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { callCostCents } from "./one-shot.ts";

const usage = {
  inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0, noCacheTokens: 2000 },
  inputTokens: 2000,
  outputTokenDetails: { reasoningTokens: 0, textTokens: 100 },
  outputTokens: 100,
  totalTokens: 2100,
};

const pricing = { input: 5, output: 25 };

test("a call costs what the gateway reports it charged, else its listed price times its tokens", () => {
  assert.equal(
    callCostCents({ pricing, providerMetadata: { gateway: { cost: "0.0123" } }, usage }),
    1.23,
  );
  assert.equal(callCostCents({ pricing, providerMetadata: { gateway: { cost: 0.5 } }, usage }), 50);
  assert.equal(callCostCents({ pricing, providerMetadata: undefined, usage }), 1.25);
  assert.equal(
    callCostCents({ pricing, providerMetadata: { gateway: { routing: {} } }, usage }),
    1.25,
  );
  assert.equal(callCostCents({ pricing: null, providerMetadata: undefined, usage }), null);
});
