// No DOM library: a browser global in server code is a type error, not a ReferenceError at run time.
// When a browser module's types reach the service, keep them out of what manifests and server
// entries import (as the SDK keeps a field type's app half apart) instead of adding the library.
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
