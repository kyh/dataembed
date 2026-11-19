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
