import assert from "node:assert/strict";
import { test } from "node:test";

import { skillsFor } from "./skill-catalog.ts";

const namesFor = (...args: Parameters<typeof skillsFor>) =>
  skillsFor(...args).map((skill) => skill.name);

test("a credential gets the skills its scope can carry out", () => {
  assert.deepEqual(namesFor({ agentSession: null, scope: "read" }), ["pipeline-review"]);
  assert.deepEqual(namesFor({ agentSession: null, scope: "admin" }), [
    "importing-records",
    "changing-schema",
    "building-plugins",
    "pipeline-review",
    "dedupe-records",
  ]);
});

test("the copilot's own skill reaches a copilot thread, never a job or an automation", () => {
  assert.ok(
    namesFor({ agentSession: { id: "a", kind: "thread" }, scope: "write" }).includes(
      "enrich-records",
    ),
  );

  for (const kind of ["fill", "find_records", "automation"] as const) {
    assert.ok(
      !namesFor({ agentSession: { id: "a", kind }, scope: "write" }).includes("enrich-records"),
      kind,
    );
  }
});
