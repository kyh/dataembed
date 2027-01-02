import assert from "node:assert/strict";
import { test } from "node:test";

import { bestViews } from "./best-views.ts";

const view = (id: string, sketch: string, saved = true) => ({ id, saved, sketch });
const ids = (views: readonly { id: string }[]) => views.map(({ id }) => id);

test("four kinds come before a second of any, in the order they were given", () => {
  const { best, more } = bestViews([
    view("pipeline", "page"),
    view("all", "table"),
    view("board", "kanban/board"),
    view("soon", "table"),
    view("capacity", "chart"),
    view("late", "table"),
    view("sql", "sql"),
  ]);

  assert.deepEqual(ids(best), ["pipeline", "all", "board", "capacity"]);
  assert.deepEqual(ids(more), ["soon", "late", "sql"]);
});

test("a map and a timeline come before tables and charts, wherever they stand", () => {
  const { best, more } = bestViews([
    view("pipeline", "page"),
    view("all", "table"),
    view("board", "kanban/board"),
    view("capacity", "chart"),
    view("map", "map"),
    view("timeline", "timeline"),
    view("sql", "sql"),
  ]);

  assert.deepEqual(ids(best), ["pipeline", "board", "map", "timeline"]);
  assert.deepEqual(ids(more), ["all", "capacity", "sql"]);
});

test("with fewer kinds than places, the earliest others fill them", () => {
  const { best, more } = bestViews([
    view("a", "table"),
    view("b", "table"),
    view("c", "table"),
    view("d", "table"),
    view("e", "table"),
    view("sql", "sql"),
  ]);

  assert.deepEqual(ids(best), ["a", "b", "c", "sql"]);
  assert.deepEqual(ids(more), ["d", "e"]);
});

test("one view over is shown, not put behind More", () => {
  const { best, more } = bestViews(
    ["page", "table", "chart", "documents", "sql"].map((sketch) => view(sketch, sketch)),
  );

  assert.equal(best.length, 5);
  assert.deepEqual(more, []);
});

test("a saved queue shows first after the pages, one only on offer waits behind the rest", () => {
  const others = [
    view("pipeline", "page"),
    view("map", "map"),
    view("timeline", "timeline"),
    view("board", "kanban/board"),
    view("all", "table"),
  ];

  assert.deepEqual(ids(bestViews([...others, view("queue", "queue")]).best), [
    "pipeline",
    "map",
    "timeline",
    "queue",
  ]);

  assert.deepEqual(ids(bestViews([...others, view("queue", "queue", false)]).best), [
    "pipeline",
    "map",
    "timeline",
    "board",
  ]);
});
