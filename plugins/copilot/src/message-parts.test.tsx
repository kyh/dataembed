import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";

import { WRITE_ONLY_MASK } from "@repo/contract/agent-catalog";
import type { JsonObject } from "@repo/contract/crm/value-schema";

import { AssistantMessage, SessionLimitApproval } from "./message-parts";
import type { SessionLimit } from "./session-limit";

// tsx reads this package's tsconfig only for its own files, so @repo/ui's JSX compiles classic.
Object.assign(globalThis, { React });

const APPROVALS = { disabled: false, onRespond: () => null, responding: new Map() };

/** The approval card of one call waiting for the person. */
const cardOf = (toolName: string, input: JsonObject) =>
  renderToString(
    <AssistantMessage
      approvals={APPROVALS}
      message={{
        id: "message",
        parts: [
          {
            approval: { id: "approval" },
            input,
            state: "approval-requested",
            toolCallId: "call",
            toolName,
            type: "dynamic-tool",
          },
        ],
        role: "assistant",
      }}
    />,
  );

const text = (html: string) => html.replaceAll(/<[^>]*>/gu, "").replaceAll("&#x27;", "'");

/** The card's label and value rows, in order. */
const rowsOf = (html: string) =>
  [...html.matchAll(/<dt[^>]*>(?<term>.*?)<\/dt><dd[^>]*>(?<value>.*?)<\/dd>/gu)].map((match) => [
    text(match.groups?.term ?? ""),
    text(match.groups?.value ?? ""),
  ]);

/** A composite key near the 1000 characters a record id may run to. */
const longId = (line: number) => JSON.stringify(["warehouse-".repeat(90), `line-${line}`]);

const update = (recordId: string) =>
  cardOf("records_update", { object: "deals", recordId, values: { name: "A" } });

describe("the approval card", () => {
  test("a write reads as a row per field, not as its JSON", () => {
    const html = cardOf("views_update", {
      name: "Every company",
      object: "companies",
      view: "All companies",
    });
    assert.deepEqual(rowsOf(html), [
      ["Name", "Every company"],
      ["Object", "companies"],
      ["View", "All companies"],
    ]);
    assert.doesNotMatch(html, /trace-code|&quot;/u);
  });

  test("shows a long value whole", () => {
    const note = `${"a long note ".repeat(500)}and its end`;
    assert.ok(text(cardOf("records_comment", { message: note, object: "deals" })).includes(note));
  });

  test("keeps a secret masked, nested or not", () => {
    const key = text(cardOf("ai_set_api_key", { apiKey: "sk-typed", provider: "anthropic" }));
    assert.ok(key.includes(WRITE_ONLY_MASK));
    assert.ok(!key.includes("sk-typed"));
    const source = text(
      cardOf("data_sources_create", {
        connection: { host: "db.example.com", kind: "postgres", password: "hunter2" },
        name: "Production",
      }),
    );
    assert.ok(source.includes("db.example.com"));
    assert.ok(source.includes(WRITE_ONLY_MASK));
    assert.ok(!source.includes("hunter2"));
  });

  test("a record write keeps its records apart, each value by a label", () => {
    const html = cardOf("records_create", {
      object: "companies",
      records: [{ values: { domain_name: "a.example" } }, { values: { domain_name: null } }],
    });
    assert.deepEqual(rowsOf(html), [
      ["Object", "companies"],
      ["Domain name", "a.example"],
      ["Domain name", "(clear)"],
    ]);
    assert.match(text(html), /Record 1 of 2/u);
  });

  test("two updates of records with long ids read apart, each id whole", () => {
    assert.deepEqual(rowsOf(update(longId(7))), [
      ["Object", "deals"],
      ["Record ID", longId(7).replaceAll('"', "&quot;")],
      ["Name", "A"],
    ]);
    assert.notEqual(update(longId(7)), update(longId(8)));
  });

  test("an update of no values still says what it would touch", () => {
    assert.deepEqual(
      rowsOf(cardOf("records_update", { object: "deals", recordId: "7", values: {} })),
      [
        ["Object", "deals"],
        ["Record ID", "7"],
        ["Values", "(none)"],
      ],
    );
  });

  test("free-form JSON keeps its keys and nulls: the card asks the catalog for the tool's", () => {
    const html = cardOf("plugins_run_action", {
      action: "sync",
      input: { firstName: "B", first_name: "A", gone: null },
    });
    assert.deepEqual(rowsOf(html), [
      ["Action", "sync"],
      ["Input", "firstNameB"],
      ["first_name", "A"],
      ["gone", "(null)"],
    ]);
  });

  test("a call that takes nothing has no rows", () => {
    assert.deepEqual(rowsOf(cardOf("workspace_leave", {})), []);
  });
});

const LIMIT: SessionLimit = {
  kind: "session-limit",
  options: [
    { id: "continue", label: "Approve" },
    { id: "stop", label: "Stop" },
  ],
  prompt: "This session has hit the output-token limit (200K) per session.",
  requestId: "session:limit:output:200050",
};

describe("eve's prompt at a session limit", () => {
  test("shows the prompt and the options' own labels, not a tool's card", () => {
    const html = renderToString(<SessionLimitApproval approvals={APPROVALS} limit={LIMIT} />);
    assert.ok(text(html).includes(LIMIT.prompt));
    assert.match(html, />Stop<\/button>/u);
    assert.match(html, />Approve<\/button>/u);
    assert.doesNotMatch(html, /Deny|session_limit|Allow/u);
    assert.match(html, /data-tone="default"/u);
  });

  test("answers with the options' ids, the only answers eve takes", () => {
    const answers: string[][] = [];
    const card = SessionLimitApproval({
      approvals: {
        ...APPROVALS,
        onRespond: (requestId, optionId, answer) => answers.push([requestId, optionId, answer]),
      },
      limit: LIMIT,
    });
    card.props.onApprove();
    card.props.onDeny();
    assert.deepEqual(answers, [
      [LIMIT.requestId, "continue", "approve"],
      [LIMIT.requestId, "stop", "deny"],
    ]);
  });

  test("its tool part reads as nothing: no tool runs, and none would ever finish", () => {
    const part = {
      input: { kind: "output", limit: 200_000, usedTokens: 200_050 },
      toolCallId: LIMIT.requestId,
      toolMetadata: {
        eve: {
          inputRequest: LIMIT,
          kind: "tool-call" as const,
          name: "session_limit_continuation",
        },
      },
      toolName: "session_limit_continuation",
      type: "dynamic-tool" as const,
    };
    for (const parts of [
      [{ ...part, approval: { id: LIMIT.requestId }, state: "approval-requested" as const }],
      [{ ...part, approval: { id: LIMIT.requestId }, state: "approval-responded" as const }],
    ]) {
      const html = renderToString(
        <AssistantMessage
          approvals={APPROVALS}
          message={{ id: "message", parts, role: "assistant" }}
        />,
      );
      assert.equal(html, "");
    }
  });
});
