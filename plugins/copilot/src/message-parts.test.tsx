import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";

import { WRITE_ONLY_MASK } from "@repo/contract/agent-catalog";
import type { JsonObject } from "@repo/contract/crm/value-schema";

import { AssistantMessage } from "./message-parts";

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
      ["Domain name", "a.example"],
      ["Domain name", "(clear)"],
    ]);
    assert.match(text(html), /Record 1 of 2/u);
  });

  test("a call that takes nothing has no rows", () => {
    assert.deepEqual(rowsOf(cardOf("workspace_leave", {})), []);
  });
});
