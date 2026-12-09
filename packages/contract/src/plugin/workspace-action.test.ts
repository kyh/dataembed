import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { accessAt } from "../index.ts";
import type { JsonObject } from "../value/value-schema.ts";
import {
  workspaceActionCallInput,
  workspaceActionDiagnostics,
  workspaceActionInputSchema,
  workspaceActionSchema,
  workspaceActionTargetProblem,
} from "./workspace-action.ts";

const markWon = workspaceActionSchema.parse({
  call: {
    input: {
      object: { $target: "object" },
      records: {
        $eachRecord: {
          recordId: { $target: "recordId" },
          values: { note: { $input: "note" }, stage: "Won" },
        },
      },
    },
    procedure: "records.update",
  },
  description: "Move the deals to Won.",
  icon: "square-check",
  id: "mark-won",
  objects: ["deals"],
  params: { note: { optional: true, title: "Note", type: "string" } },
  target: "records",
  title: "Mark as won",
});

describe("a workspace action", () => {
  test("calls one agent tool a panel may call, its references naming its params and its target", () => {
    assert.deepEqual(workspaceActionDiagnostics(markWon, "actions[0]", accessAt), []);

    assert.deepEqual(
      workspaceActionDiagnostics(
        {
          call: {
            input: {
              a: { $input: "missing" },
              b: [{ $target: "field" }],
              c: { $input: "x", y: 1 },
              d: { $eachRecord: { id: { $target: "recordId" } } },
            },
            procedure: "records.delete",
          },
          params: {},
          target: "object",
        },
        "actions[1]",
        accessAt,
      ),
      [
        {
          message: "records.delete can't be undone, so an action may not call it",
          path: "actions[1].call.procedure",
        },
        {
          message: "$input names a param of this action: it has none",
          path: "actions[1].call.input.a",
        },
        {
          message: "A object action's $target here is one of: object",
          path: "actions[1].call.input.b[0]",
        },
        {
          message: 'A reference holds only $input, $target or $eachRecord: { "$input": "<param>" }',
          path: "actions[1].call.input.c",
        },
        { message: "Only a records action has $eachRecord", path: "actions[1].call.input.d" },
      ],
    );

    assert.equal(
      workspaceActionDiagnostics(
        { call: { procedure: "actions.run" }, params: {}, target: "workspace" },
        "a",
        accessAt,
      )[0]?.message,
      "actions.run reaches outside the workspace, so an action may not call it",
      "an action never runs another",
    );

    const wholeInputs: JsonObject[] = [
      { $target: "recordIds" },
      { $eachRecord: { recordId: { $target: "recordId" } } },
      { $input: "name" },
    ];

    for (const input of wholeInputs) {
      assert.deepEqual(
        workspaceActionDiagnostics(
          {
            call: { input, procedure: "records.update" },
            params: { name: { title: "Name", type: "string" } },
            target: "records",
          },
          "a",
          accessAt,
        )[0]?.path,
        "a.call.input",
        `a reference can't be the whole input: ${JSON.stringify(input)}`,
      );
    }

    assert.deepEqual(
      workspaceActionDiagnostics(
        {
          call: { input: { $input: "missing" }, procedure: "records.update" },
          params: {},
          target: "records",
        },
        "a",
        accessAt,
      ).map(({ message }) => message),
      [
        'The input is an object of the call\'s fields, with references inside: { "name": { "$input": "name" } }',
        "$input names a param of this action: it has none",
      ],
      "and what's wrong with the reference itself",
    );
  });

  test("asks for its params, each required unless optional", () => {
    const schema = workspaceActionInputSchema({
      count: { title: "Count", type: "number" },
      note: { optional: true, title: "Note", type: "string" },
    });

    assert.ok(schema.safeParse({ count: 2 }).success);
    assert.ok(!schema.safeParse({}).success);
    assert.ok(!schema.safeParse({ count: 2, other: 1 }).success, "an unknown param is refused");
  });

  test("fills its call's input from what it was given; a param left out drops its key", () => {
    const target = { object: "deals", recordIds: ["7", "9"] };

    assert.deepEqual(workspaceActionCallInput(markWon, { note: "Signed" }, target), {
      object: "deals",
      records: [
        { recordId: "7", values: { note: "Signed", stage: "Won" } },
        { recordId: "9", values: { note: "Signed", stage: "Won" } },
      ],
    });
    assert.deepEqual(workspaceActionCallInput(markWon, {}, target), {
      object: "deals",
      records: [
        { recordId: "7", values: { stage: "Won" } },
        { recordId: "9", values: { stage: "Won" } },
      ],
    });
  });

  test("takes exactly what its target kind names, on its objects only", () => {
    assert.equal(
      workspaceActionTargetProblem(markWon, { object: "deals", recordIds: ["1"] }),
      null,
    );
    assert.equal(
      workspaceActionTargetProblem(markWon, { object: "deals", recordIds: [] }),
      '"Mark as won" runs on at least one record.',
    );
    assert.equal(
      workspaceActionTargetProblem(markWon, { field: "stage", object: "deals", recordIds: ["1"] }),
      '"Mark as won" runs on target.object and target.recordIds, not target.field.',
    );
    assert.equal(
      workspaceActionTargetProblem(markWon, { object: "people", recordIds: ["1"] }),
      '"Mark as won" runs on deals, not people.',
    );
    assert.equal(
      workspaceActionTargetProblem({ ...markWon, target: "workspace" }, { object: "deals" }),
      '"Mark as won" runs on no target, not target.object.',
    );
  });
});
