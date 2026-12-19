import assert from "node:assert/strict";
import { test } from "node:test";

import { installInputOf } from "./workspace-document.ts";

test("an export reads as its document, a template as its document and bindings", () => {
  assert.deepEqual(installInputOf('{"format":1,"views":[]}'), {
    document: { format: 1, views: [] },
  });
  assert.deepEqual(installInputOf('{"bindings":{"deal":"deals"},"document":{"format":1}}'), {
    bindings: { deal: "deals" },
    document: { format: 1 },
  });
});

test("text that isn't a JSON object reads as nothing to install", () => {
  assert.equal(installInputOf(""), null);
  assert.equal(installInputOf("[1]"), null);
  assert.equal(installInputOf('{"document":"x"}'), null);
});
