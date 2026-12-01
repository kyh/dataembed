import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { provenanceShown, sourceShown } from "./provenance.ts";

describe("a source", () => {
  test("links to a web page, named by its title or else its host", () => {
    assert.deepEqual(sourceShown({ title: "About Acme", url: "https://acme.com/about" }), {
      href: "https://acme.com/about",
      label: "About Acme",
    });
    assert.deepEqual(sourceShown({ url: "http://acme.com/pricing?plan=team" }), {
      href: "http://acme.com/pricing?plan=team",
      label: "acme.com",
    });
    assert.equal(sourceShown({ title: "  ", url: "https://acme.com" }).label, "acme.com");
  });

  test("is plain text when its address is anything but http or https", () => {
    const unsafe = [
      // oxlint-disable-next-line no-script-url -- the address a source must never link to
      "javascript:alert(1)",
      "data:text/html,<p>hi",
      "not a url",
      "//acme.com",
    ];

    for (const url of unsafe) {
      assert.deepEqual(sourceShown({ url }), { href: null, label: url });
    }

    assert.deepEqual(sourceShown({ title: "Notes", url: "file:///etc/passwd" }), {
      href: null,
      label: "Notes",
    });
  });
});

describe("a change's provenance", () => {
  test("shows its model, its reasoning and evidence, and its sources", () => {
    assert.deepEqual(
      provenanceShown({
        actor: { id: "agent-1", name: "Copilot", kind: "agent_session" },
        evidence: "“Acme employs 40 people.”",
        model: "anthropic/claude-opus-5.5",
        reasoning: "Its About page says so.",
        sources: [{ url: "https://acme.com/about" }],
      }),
      {
        evidence: "“Acme employs 40 people.”",
        long: false,
        model: "anthropic/claude-opus-5.5",
        reasoning: "Its About page says so.",
        sources: [{ href: "https://acme.com/about", label: "acme.com" }],
      },
    );
  });

  test("is nothing to show when it names only who wrote the value, or blanks", () => {
    assert.equal(provenanceShown({ actor: { id: "u1", name: "Ada", kind: "user" } }), null);
    assert.equal(provenanceShown({ evidence: " ", model: "", reasoning: "\n", sources: [] }), null);
  });

  test("is long once its reasoning and evidence outgrow a few lines", () => {
    const reasoning = "The page lists it. ".repeat(20);
    assert.equal(provenanceShown({ reasoning })?.long, true);
    assert.equal(provenanceShown({ evidence: reasoning })?.long, true);
    assert.equal(provenanceShown({ reasoning: "The page lists it." })?.long, false);
  });
});
