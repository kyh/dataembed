import assert from "node:assert/strict";
import { test } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";

import { peekText } from "./cell-peek-dialog";
import { recordDocument } from "./documents-view";

const field = (id: string, slug: string) => ({ id, slug }) satisfies Pick<Attribute, "id" | "slug">;

test("a peek shows a json value laid out, and any other whole", () => {
  assert.equal(
    peekText({ type: "json" }, { address: { city: "Berlin" } }),
    '{\n  "address": {\n    "city": "Berlin"\n  }\n}',
  );
  assert.equal(peekText({ type: "multi_select" }, ["a", "b"]), '[\n  "a",\n  "b"\n]');
  assert.equal(peekText({ type: "long_text" }, "x".repeat(5000)), "x".repeat(5000));
  assert.equal(peekText({ type: "text" }, null), "");
});

test("a document names each field by slug, an empty one as null", () => {
  assert.deepEqual(
    recordDocument({ id: "1", values: { a: "Acme", c: { tier: "gold" } } }, [
      field("a", "name"),
      field("b", "email"),
      field("c", "profile"),
    ]),
    { email: null, name: "Acme", profile: { tier: "gold" } },
  );
});
