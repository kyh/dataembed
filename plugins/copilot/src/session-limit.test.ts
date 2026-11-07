import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { deliverAnswer, heldAtLimit } from "./session-limit";

const LIMIT = {
  action: {
    callId: "wrun_1:limit:output:200050",
    input: { kind: "output", limit: 200_000, usedTokens: 200_050 },
    kind: "tool-call",
    toolName: "session_limit_continuation",
  },
  allowFreeform: false,
  display: "confirmation",
  kind: "session-limit",
  options: [
    {
      description: "Grant a fresh token budget",
      id: "continue",
      label: "Approve",
      style: "primary",
    },
    { description: "Stop now", id: "stop", label: "Stop", style: "danger" },
  ],
  prompt: "This session has hit the output-token limit (200K) per session.",
  requestId: "wrun_1:limit:output:200050",
};

const requested = { data: { requests: [LIMIT] }, type: "input.requested" };
const resolved = {
  data: { resolutions: [{ outcome: "answered", requestId: LIMIT.requestId }] },
  type: "input.resolved",
};
const parked = [
  { data: {}, type: "turn.completed" },
  { data: {}, type: "session.waiting" },
];
const cancelled = { data: {}, type: "turn.cancelled" };

describe("heldAtLimit", () => {
  test("is the prompt eve raised, through the turn parking on it", () => {
    const limit = heldAtLimit([{ data: {}, type: "turn.started" }, requested, ...parked]);
    assert.equal(limit?.prompt, LIMIT.prompt);
    assert.equal(limit?.requestId, LIMIT.requestId);
    assert.deepEqual(
      limit?.options.map((option) => option.id),
      ["continue", "stop"],
    );
  });

  test("lets go once the prompt is answered", () => {
    assert.equal(heldAtLimit([requested, ...parked, resolved, ...parked]), null);
  });

  test("is the prompt raised again with the id of one answered: no tokens were spent since", () => {
    const again = [requested, ...parked, resolved, cancelled, requested];
    assert.equal(heldAtLimit([...again, ...parked])?.requestId, LIMIT.requestId);
    assert.equal(heldAtLimit([...again, ...parked, resolved]), null);
  });

  test("lets go when a cancelled turn takes the prompt with it: eve resolves nothing for it", () => {
    const stopped = [requested, ...parked, cancelled, { data: {}, type: "session.waiting" }];
    assert.equal(heldAtLimit(stopped), null);
  });

  test("is the prompt raised again after a cancelled turn took it", () => {
    const stopped = [requested, ...parked, cancelled];
    assert.equal(heldAtLimit([...stopped, requested, ...parked])?.requestId, LIMIT.requestId);
  });

  test("a tool's approval is no limit, and an answer to one doesn't release it", () => {
    const approval = {
      data: {
        requests: [
          {
            kind: "tool-approval",
            options: [
              { id: "approve", label: "Approve" },
              { id: "cancel", label: "Cancel" },
            ],
            prompt: "Approve?",
            requestId: "call_1",
          },
        ],
      },
      type: "input.requested",
    };
    const answered = { data: { resolutions: [{ requestId: "call_1" }] }, type: "input.resolved" };
    assert.equal(heldAtLimit([approval, ...parked]), null);
    assert.equal(heldAtLimit([requested, approval, answered])?.requestId, LIMIT.requestId);
  });

  test("no events hold nothing", () => {
    assert.equal(heldAtLimit([]), null);
  });
});

describe("deliverAnswer", () => {
  const responses = [{ optionId: "continue", requestId: LIMIT.requestId }];

  /** The routes one answer took, in order. */
  const routesOf = async (status?: "open" | "responded" | "settled") => {
    const taken: string[] = [];
    await deliverAnswer(responses, status, {
      respond: (answers) => {
        assert.deepEqual(answers, responses);
        taken.push("store");
        return Promise.resolve();
      },
      session: {
        respond: (answers) => {
          assert.deepEqual(answers, responses);
          taken.push("session");
          return Promise.resolve({
            result: () => {
              taken.push("turn's end");
              return Promise.resolve({});
            },
          });
        },
      },
    });
    return taken;
  };

  test("answers an open prompt through the store", async () => {
    assert.deepEqual(await routesOf("open"), ["store"]);
    assert.deepEqual(await routesOf(), ["store"]);
  });

  test("answers an id the store refuses through the session, up to the turn's end", async () => {
    assert.deepEqual(await routesOf("settled"), ["session", "turn's end"]);
    assert.deepEqual(await routesOf("responded"), ["session", "turn's end"]);
  });
});
