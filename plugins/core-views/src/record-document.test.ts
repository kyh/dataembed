import assert from "node:assert/strict";
import { test } from "node:test";

import type { Field } from "@repo/contract/field/field-schema";

import { recordDocument } from "./record-document.ts";

const field = (id: string, slug: string) => ({ id, slug }) satisfies Pick<Field, "id" | "slug">;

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
