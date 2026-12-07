import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { statementsOf } from "@repo/contract/sql/sql-statements";

import type { SqlAiEdit, SqlAiEditEvent, SqlEditTarget } from "./sql-ai-edit.ts";
import { editTargetOf, fixTargetOf, nextAiEdit, targetHolds } from "./sql-ai-edit.ts";

const SQL = "select 1;\nselect * from deals;";
const IDLE: SqlAiEdit = { kind: "idle" };
const SELECTION = editTargetOf(SQL, { from: 10, to: 18 });
const WHOLE = editTargetOf(SQL, { from: 4, to: 4 });

const prompt = (target: SqlEditTarget) => ({ kind: "prompt", target }) satisfies SqlAiEditEvent;

const askEdit = (target: SqlEditTarget) =>
  ({ kind: "ask", target, via: "edit" }) satisfies SqlAiEditEvent;

const askFix = (target: SqlEditTarget) =>
  ({ kind: "ask", target, via: "fix" }) satisfies SqlAiEditEvent;

const answered = (after: string) => ({ after, kind: "answered" }) satisfies SqlAiEditEvent;

const refused: SqlAiEditEvent = { kind: "refused" };
const close: SqlAiEditEvent = { kind: "close" };

const fold = (events: readonly SqlAiEditEvent[], from: SqlAiEdit = IDLE) => {
  let edit = from;

  for (const event of events) {
    edit = nextAiEdit(edit, event);
  }

  return edit;
};

describe("nextAiEdit", () => {
  test("an edit goes prompt, ask, answer, and closes", () => {
    const proposed = fold([prompt(SELECTION), askEdit(SELECTION), answered("select id")]);
    assert.deepEqual(proposed, {
      after: "select id",
      kind: "proposed",
      target: SELECTION,
      via: "edit",
    });
    assert.deepEqual(nextAiEdit(proposed, close), IDLE);
  });

  test("a second ask or prompt while one is out returns the same object", () => {
    const asking = fold([askFix(SELECTION)]);
    assert.equal(nextAiEdit(asking, askFix(WHOLE)), asking);
    assert.equal(nextAiEdit(asking, prompt(WHOLE)), asking);
    assert.equal(nextAiEdit(asking, askEdit(WHOLE)), asking);
  });

  test("an edit is asked only from its prompt", () => {
    assert.equal(nextAiEdit(IDLE, askEdit(SELECTION)), IDLE);

    const proposed = fold([askFix(SELECTION), answered("select 2")]);
    assert.equal(nextAiEdit(proposed, askEdit(SELECTION)), proposed);
  });

  test("a refused edit returns to its prompt; a refused fix goes idle", () => {
    assert.deepEqual(fold([prompt(SELECTION), askEdit(SELECTION), refused]), {
      kind: "prompting",
      target: SELECTION,
    });
    assert.deepEqual(fold([askFix(SELECTION), refused]), IDLE);
  });

  test("an answer or refusal with nothing out is ignored", () => {
    const prompting = fold([prompt(WHOLE)]);
    assert.equal(nextAiEdit(prompting, answered("select 3")), prompting);
    assert.equal(nextAiEdit(prompting, refused), prompting);
    assert.equal(nextAiEdit(IDLE, answered("select 3")), IDLE);
  });

  test("closing while a request is out drops its answer", () => {
    assert.deepEqual(fold([askFix(SELECTION), close, answered("select 4")]), IDLE);
  });

  test("a prompt or a fix over a shown diff replaces it", () => {
    const proposed = fold([askFix(SELECTION), answered("select 5")]);
    assert.deepEqual(nextAiEdit(proposed, prompt(WHOLE)), { kind: "prompting", target: WHOLE });
    assert.deepEqual(nextAiEdit(proposed, askFix(WHOLE)), {
      kind: "asking",
      target: WHOLE,
      via: "fix",
    });
  });
});

describe("targetHolds", () => {
  test("the text unchanged holds", () => {
    assert.equal(targetHolds(SQL, SELECTION), true);
    assert.equal(targetHolds(SQL, WHOLE), true);
  });

  test("a selection moved by an edit above it doesn't", () => {
    assert.equal(targetHolds(`-- note\n${SQL}`, SELECTION), false);
  });

  test("a selection changed in place doesn't", () => {
    assert.equal(targetHolds(SQL.replace("select *", "select x"), SELECTION), false);
  });

  test("a whole tab changed after its end doesn't", () => {
    assert.equal(targetHolds(`${SQL}\nselect 2;`, WHOLE), false);
  });

  test("a blank whole tab typed into doesn't", () => {
    assert.equal(targetHolds("select 1", editTargetOf("", { from: 0, to: 0 })), false);
  });

  test("a failed statement holds until it moves", () => {
    const [, statement] = statementsOf(SQL);
    assert.ok(statement);

    const target = fixTargetOf(statement);
    assert.equal(target.text, statement.sql);
    assert.equal(targetHolds(SQL, target), true);
    assert.equal(targetHolds(` ${SQL}`, target), false);
  });
});
