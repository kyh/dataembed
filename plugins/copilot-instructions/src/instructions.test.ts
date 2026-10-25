import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { workspaceInstructions } from "./instructions";
import { MAX_INSTRUCTIONS_LENGTH, manifest } from "./manifest";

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

  it("caps the text at the maximum length", () => {
    const text = workspaceInstructions({ instructions: "a".repeat(MAX_INSTRUCTIONS_LENGTH + 50) });
    assert.equal(text?.length, MAX_INSTRUCTIONS_LENGTH);
  });
});

describe("manifest", () => {
  it("declares the instructions text setting", () => {
    assert.equal(manifest.id, "copilot-instructions");
    assert.equal(manifest.settings.instructions.type, "text");
    assert.equal(manifest.settings.instructions.label, "Workspace instructions");
  });
});
