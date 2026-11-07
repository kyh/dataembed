import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ClientError } from "eve/client";

import { COPILOT_UNREACHABLE_MESSAGE } from "@repo/contract/ai/ai-setup-copy";
import { MODEL_ERROR_MESSAGES } from "@repo/plugin-sdk/model-error";

import {
  approvalFailureMessage,
  describeFailure,
  isAuthFailure,
  isServerFailure,
  isUndelivered,
  latestFailure,
  requestFailureMessage,
} from "./turn-failure";

const GATEWAY_TEXT = "AI Gateway received no credentials.";

describe("a failed request to eve", () => {
  test("from a server reads the same whatever it answered", () => {
    const html = new ClientError(502, "<html></html>", { "content-type": "text/html" });
    for (const error of [new ClientError(500, "Internal Server Error"), html]) {
      assert.equal(isServerFailure(error), true);
      assert.equal(requestFailureMessage(error), COPILOT_UNREACHABLE_MESSAGE);
    }
  });

  test("eve refused, or never sent, keeps its own words", () => {
    for (const error of [new ClientError(403, "Not yours."), new Error("Failed to fetch")]) {
      assert.equal(isServerFailure(error), false);
      assert.equal(requestFailureMessage(error), error.message);
    }
  });

  test("answering an approval reads the same way", () => {
    assert.equal(
      approvalFailureMessage(new ClientError(500, "Internal Server Error")),
      `Couldn't send your answer: ${COPILOT_UNREACHABLE_MESSAGE}`,
    );
    assert.equal(
      approvalFailureMessage(new ClientError(403, "Not yours.")),
      "Couldn't send your answer: Not yours.",
    );
    assert.equal(approvalFailureMessage(), "Couldn't send your answer.");
  });
});

describe("isUndelivered", () => {
  const submitted = { metadata: { status: "submitted" } } as const;
  const failed = { metadata: { status: "failed" } } as const;

  test("is true of a message eve never got, and of one whose turn failed", () => {
    assert.equal(isUndelivered(failed, { status: "completed" }), true);
    assert.equal(isUndelivered(failed), true);
    assert.equal(isUndelivered(submitted, { status: "failed" }), true);
  });

  test("is false of a message on its way or answered", () => {
    assert.equal(isUndelivered(submitted, { status: "completed" }), false);
    assert.equal(isUndelivered(submitted), false);
    assert.equal(isUndelivered(), false);
  });
});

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

  test("forgets a failure a later turn got past", () => {
    const events = [
      { data: { code: "MODEL_CALL_FAILED", message: GATEWAY_TEXT }, type: "turn.failed" },
      { data: {}, type: "turn.started" },
      { data: {}, type: "message.delta" },
      { data: {}, type: "turn.completed" },
      { data: {}, type: "session.completed" },
    ];
    assert.equal(latestFailure(events), null);
    assert.equal(latestFailure(events.slice(0, 2)), null);
  });

  test("still reports a failure the session parked after", () => {
    const events = [
      { data: { code: "MODEL_CALL_FAILED", message: GATEWAY_TEXT }, type: "turn.failed" },
      { data: {}, type: "session.waiting" },
    ];
    assert.deepEqual(latestFailure(events), { code: "MODEL_CALL_FAILED", message: GATEWAY_TEXT });
  });

  test("ignores events that aren't about turns or sessions", () => {
    const events = [
      { data: { code: "A", message: "failed" }, type: "turn.failed" },
      { data: {}, type: "message.delta" },
    ];
    assert.deepEqual(latestFailure(events), { code: "A", message: "failed" });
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
        "Your Anthropic key was rejected. Update it in Settings → AI & agents, then start a new conversation.",
    });
    assert.match(describeFailure(rejected, "openai").message, /^Your OpenAI key was rejected\./u);
    // A workspace key's owner never sees the gateway's wording.
    assert.doesNotMatch(describeFailure(rejected, "anthropic").message, /Gateway/u);
  });

  test("points a rejected gateway credential at the deployment, or at a key of one's own", () => {
    assert.deepEqual(describeFailure(rejected, "gateway"), {
      linkToSettings: true,
      message: MODEL_ERROR_MESSAGES.rejectedGatewayKey,
    });
    assert.match(MODEL_ERROR_MESSAGES.rejectedGatewayKey, /AI_GATEWAY_API_KEY/u);
  });

  test("words a rejection neutrally while the provider isn't known", () => {
    assert.deepEqual(describeFailure(rejected, null), {
      linkToSettings: true,
      message: MODEL_ERROR_MESSAGES.rejectedKey,
    });
    assert.doesNotMatch(MODEL_ERROR_MESSAGES.rejectedKey, /Gateway/u);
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

  test("keeps eve's text for other failures on the AI Gateway", () => {
    const limited = {
      code: "MODEL_CALL_FAILED",
      details: { upstreamStatusCode: 429 },
      message: "Rate limited.",
    };
    assert.deepEqual(describeFailure(limited, "gateway"), {
      linkToSettings: false,
      message: "Rate limited.",
    });
    assert.deepEqual(describeFailure(limited, null), {
      linkToSettings: false,
      message: "Rate limited.",
    });
  });
});
