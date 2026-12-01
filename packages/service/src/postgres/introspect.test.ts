import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseCheckInValues } from "./introspect.ts";

describe("parseCheckInValues", () => {
  test("reads text and varchar IN lists, unescaping quotes", () => {
    assert.deepEqual(
      parseCheckInValues(
        "CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text, 'it''s complicated'::text])))",
      ),
      ["open", "closed", "it's complicated"],
    );
    assert.deepEqual(
      parseCheckInValues(
        "CHECK (((kind)::text = ANY ((ARRAY['a'::character varying, 'b, c'::character varying])::text[])))",
      ),
      ["a", "b, c"],
    );
    assert.deepEqual(parseCheckInValues(`CHECK (("Status" = ANY (ARRAY['x'::text])))`), ["x"]);
  });

  test("ignores every other kind of check", () => {
    for (const definition of [
      "CHECK ((char_length(name) > 3))",
      "CHECK (((status IS NULL) OR (status = ANY (ARRAY['a'::text]))))",
      "CHECK (((status = ANY (ARRAY['a'::text])) AND (status <> 'b'::text)))",
      "CHECK ((status = ANY (ARRAY[lower(name), 'b'::text])))",
      "CHECK ((status = 'a'::text))",
      "UNIQUE (status)",
    ]) {
      assert.equal(parseCheckInValues(definition), null, definition);
    }
  });
});
