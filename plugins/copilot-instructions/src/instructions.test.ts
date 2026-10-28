import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { workspaceInstructions } from "./instructions";
import { manifest, MAX_INSTRUCTIONS_LENGTH } from "./manifest";

describe("workspaceInstructions", () => {
  it("returns the trimmed setting", () => {
    assert.equal(
      workspaceInstructions({ instructions: "  Deals are in USD.\n" }),
      "Deals are in USD.",
    );
  });

  it("returns null for blank, missing or non-text settings", () => {
    assert.equal(workspaceInstructions({ instructions: "   \n\t" }), null);
    assert.equal(workspaceInstructions({}), null);
    assert.equal(workspaceInstructions({ instructions: 42 }), null);
    assert.equal(workspaceInstructions({ instructions: null }), null);
  });

  it("is a setting no longer than the maximum length, which the runtime holds it to", () => {
    assert.equal(manifest.settings.instructions.maxLength, MAX_INSTRUCTIONS_LENGTH);
  });
});
