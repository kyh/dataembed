/**
 * The service runs only on the server, so it compiles without the DOM library: a browser global
 * (`document`, `window`, `navigator`) in a router, the record service or a plugin's server entry is
 * a type error, not a ReferenceError at run time. When a browser module's types reach the service,
 * keep them out of what the manifests and server entries import (as the SDK keeps a field type's
 * app half in `contributions/field-type-app.ts`) instead of adding the library.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { z } from "zod";

const tsconfigSchema = z.object({
  compilerOptions: z.object({ lib: z.array(z.string()).default([]) }),
});

test("the service compiles without the DOM library", () => {
  const { compilerOptions } = tsconfigSchema.parse(
    JSON.parse(readFileSync(new URL("../tsconfig.json", import.meta.url), "utf-8")),
  );
  assert.deepEqual(
    compilerOptions.lib.filter((lib) => /^dom\b/iu.test(lib)),
    [],
  );
});
