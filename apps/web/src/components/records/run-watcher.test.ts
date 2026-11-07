import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Run, RunStatus } from "@repo/contract/plugin/plugin-schema";

import { createRunWatcher } from "./run-watcher";

const run = (id: string, status: RunStatus, done = 0): Run => ({
  actionId: "fill",
  createdAt: "2026-11-06T00:00:00.000Z",
  error: null,
  finishedAt: null,
  id,
  objectId: "o1",
  pluginId: "ai-enrich",
  progress: { done, label: null, total: 4 },
  result: null,
  startedAt: null,
  status,
  title: "Fill column",
});

const watcher = () => {
  const announced: string[] = [];
  let refreshes = 0;
  const watch = createRunWatcher({
    announce: ({ id, status }) => announced.push(`${id} ${status}`),
    refresh: () => {
      refreshes += 1;
    },
  });
  return { announced, refreshes: () => refreshes, watch };
};

describe("createRunWatcher", () => {
  test("each step of a run's progress refreshes; a poll that shows no move doesn't", () => {
    const { refreshes, watch } = watcher();
    watch([run("r1", "running", 1)]);
    assert.equal(refreshes(), 0, "the first look only takes note");

    watch([run("r1", "running", 1)]);
    assert.equal(refreshes(), 0);

    watch([run("r1", "running", 2)]);
    assert.equal(refreshes(), 1);

    watch([run("r1", "completed", 4)]);
    assert.equal(refreshes(), 2);
  });

  test("a run that starts after the page opened refreshes too", () => {
    const { refreshes, watch } = watcher();
    watch([]);
    watch([run("r1", "queued")]);
    assert.equal(refreshes(), 1);
  });

  test("says how a run it saw running ended, once; one that ended before stays quiet", () => {
    const { announced, watch } = watcher();
    watch([run("r1", "completed", 4), run("r2", "running", 1)]);
    assert.deepEqual(announced, []);

    watch([run("r1", "completed", 4), run("r2", "failed", 1)]);
    watch([run("r1", "completed", 4), run("r2", "failed", 1)]);
    assert.deepEqual(announced, ["r2 failed"]);
  });
});
