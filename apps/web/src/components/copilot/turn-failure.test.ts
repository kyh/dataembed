import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { describeFailure, isAuthFailure, latestFailure } from "./turn-failure";

const GATEWAY_TEXT = "AI Gateway received no credentials.";

describe("latestFailure", () => {
  test("is the last turn or session failure", () => {
    const events = [
      { data: { code: "A", message: "first" }, type: "turn.failed" },
      { data: {}, type: "turn.started" },
      { data: { code: "B", details: { x: 1 }, message: "second" }, type: "session.failed" },
      { data: {}, type: "session.waiting" },
    ];
    assert.deepEqual(latestFailure(events), { code: "B", details: { x: 1 }, message: "second" });
    assert.equal(latestFailure([{ type: "turn.completed" }]), null);
  });
});

describe("isAuthFailure", () => {
  test("recognises a rejected key however eve reports it", () => {
    for (const failure of [
      { code: "MODEL_CALL_FAILED", details: { upstreamStatusCode: 401 }, message: "x" },
      { code: "MODEL_CALL_FAILED", details: { statusCode: 403 }, message: "x" },
      {
        code: "MODEL_CALL_FAILED",
        details: { upstreamType: "authentication_error" },
        message: "x",
      },
      { code: "MODEL_CALL_FAILED", message: GATEWAY_TEXT },
    ]) {
      assert.equal(isAuthFailure(failure), true, JSON.stringify(failure));
    }
  });

  test("leaves other failures alone", () => {
    assert.equal(
      isAuthFailure({
        code: "MODEL_CALL_FAILED",
        details: { upstreamStatusCode: 429 },
        message: "x",
      }),
      false,
    );
    assert.equal(isAuthFailure({ code: "TOOL_FAILED", message: GATEWAY_TEXT }), false);
  });
});

describe("describeFailure", () => {
  const rejected = {
    code: "MODEL_CALL_FAILED",
    details: { upstreamMessage: "invalid x-api-key", upstreamStatusCode: 401 },
    message: GATEWAY_TEXT,
  };

  test("names the workspace's own provider when its key is rejected", () => {
    assert.deepEqual(describeFailure(rejected, "anthropic"), {
      linkToSettings: true,
      message:
        "Your Anthropic key was rejected. Update it in Settings → AI, then start a new conversation.",
    });
    assert.match(describeFailure(rejected, "openai").message, /^Your OpenAI key was rejected\./u);
  });

  test("prefers the provider's own message over eve's for other failures", () => {
    const overloaded = {
      code: "MODEL_CALL_FAILED",
      details: { upstreamMessage: "Overloaded", upstreamStatusCode: 529 },
      message: "The model call failed.",
    };
    assert.deepEqual(describeFailure(overloaded, "anthropic"), {
      linkToSettings: false,
      message: "Overloaded",
    });
  });

  test("keeps eve's text on the AI Gateway, where it is accurate", () => {
    assert.deepEqual(describeFailure(rejected, "gateway"), {
      linkToSettings: false,
      message: GATEWAY_TEXT,
    });
  });
});
