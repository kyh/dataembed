import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { contract } from "./index.ts";
import { callsIn, parityProblems } from "./surface-parity.ts";

const everything = Object.entries(contract).flatMap(([namespace, router]) =>
  Object.keys(router).map((name) => `${namespace}.${name}`),
);

const without = (left: string) => everything.filter((name) => name !== left);

const NONE = { extras: {}, gaps: {} };

const REASON = "A reason long enough to read.";

describe("parityProblems", () => {
  test("says nothing of a surface that offers the whole contract", () => {
    assert.deepEqual(parityProblems(NONE, everything), []);
  });

  test("names a procedure the surface lacks, until a gap says why", () => {
    assert.deepEqual(parityProblems(NONE, without("records.create")), [
      "records.create isn't here. Add it, or give the reason in gaps.",
    ]);

    const explained = { extras: {}, gaps: { "records.create": REASON } };

    assert.deepEqual(parityProblems(explained, without("records.create")), []);
  });

  test("names what the surface does alone, until an extra says why", () => {
    const offered = [...everything, "records.archive"];

    assert.deepEqual(parityProblems(NONE, offered), [
      "records.archive is only here. Make it a procedure, or give the reason in extras.",
    ]);
    assert.deepEqual(
      parityProblems({ extras: { "records.archive": REASON }, gaps: {} }, offered),
      [],
    );
  });

  test("names an exception that no longer holds, or gives no reason", () => {
    const stale = { extras: { "records.archive": REASON }, gaps: { "records.create": "later" } };

    assert.deepEqual(parityProblems(stale, everything), [
      "records.create is here now. Remove it from gaps.",
      "records.archive is no longer here. Remove it from extras.",
      "records.create needs a real reason.",
    ]);
  });
});

test("callsIn finds what source code calls, not the cache keys it builds or what it may call", () => {
  const source = `
    import { sendEmail } from "@repo/service/auth/send-email";
    useQuery({ ...orpc.records.list.queryOptions({ input }) });
    const { jobs } = await orpc.jobs
      .list.call({ workspace });
    const method = plugin ? "update" : "create";
    useMutation(orpc.plugins[method].mutationOptions());
    queryClient.invalidateQueries({ queryKey: orpc.records.search.key() });
    useMayCall(["records", "aggregate"]);
    await authClient.updateUser({ name });
    await fetch("/api/export", { method: "POST" });
  `;

  assert.deepEqual(callsIn(source).toSorted(), [
    "authClient.updateUser",
    "fetch /api/export",
    "jobs.list",
    "plugins.create",
    "plugins.update",
    "records.list",
    "service/auth/send-email",
  ]);
});
