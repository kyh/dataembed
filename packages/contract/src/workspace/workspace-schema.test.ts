import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { invitationLink, roleInSentence } from "./workspace-schema";

describe("invitationLink", () => {
  test("points at the invitation page on the given origin", () => {
    assert.equal(
      invitationLink("https://app.example.com", "inv_123"),
      "https://app.example.com/invite/inv_123",
    );
  });

  test("keeps an odd id inside its path segment", () => {
    assert.equal(
      invitationLink("http://localhost:3000", "a/b?c"),
      "http://localhost:3000/invite/a%2Fb%3Fc",
    );
  });
});

describe("roleInSentence", () => {
  test("uses the right article", () => {
    assert.equal(roleInSentence("member"), "a member");
    assert.equal(roleInSentence("admin"), "an admin");
    assert.equal(roleInSentence("owner"), "an owner");
  });
});
