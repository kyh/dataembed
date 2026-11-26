import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { ORPCError } from "@orpc/client";
import type { ImportResult } from "@repo/contract/record/import-schema";
import { toast } from "@repo/ui/components/sonner";
import { MutationObserver, QueryObserver } from "@tanstack/react-query";
import type { MutationOptions, QueryClient, QueryKey } from "@tanstack/react-query";
import { z } from "zod";

import { orpc } from "./client";
import { createQueryClient, shouldRetryQuery } from "./query-client";
import { showRead } from "./query-client.test-utils";

const options = createQueryClient().getDefaultOptions();
const { serializeData } = options.dehydrate ?? {};
const { deserializeData } = options.hydrate ?? {};

describe("dehydrate/hydrate", () => {
  test("revives every rich type the RPC protocol supports", () => {
    assert.ok(serializeData, "dehydrate.serializeData must be configured");
    assert.ok(deserializeData, "hydrate.deserializeData must be configured");

    const data = {
      at: new Date("2020-01-01T00:00:00.000Z"),
      big: 123n,
      infinite: Number.POSITIVE_INFINITY,
      lookup: new Map([[1, "one"]]),
      missing: Number.NaN,
      tags: new Set(["a", "b"]),
      url: new URL("https://example.com/path?q=1"),
    };

    const sent = JSON.stringify(serializeData(data));
    const wire: unknown = JSON.parse(sent);
    const revived: unknown = deserializeData(wire);

    assert.deepStrictEqual(revived, data);
    assert.strictEqual(z.object({ url: z.instanceof(URL) }).parse(revived).url.href, data.url.href);
  });

  test("survives a pending query, whose dehydrated data is undefined", () => {
    assert.ok(serializeData, "dehydrate.serializeData must be configured");
    assert.ok(deserializeData, "hydrate.deserializeData must be configured");

    const revived: unknown = deserializeData(serializeData(undefined));

    assert.strictEqual(revived, undefined);
  });
});

describe("query retries", () => {
  test("never retries an answer that won't change", () => {
    for (const code of [
      "BAD_REQUEST",
      "CONFLICT",
      "FORBIDDEN",
      "NOT_FOUND",
      "PRECONDITION_FAILED",
      "UNAUTHORIZED",
    ]) {
      assert.equal(shouldRetryQuery(0, new ORPCError(code)), false, code);
    }
  });

  test("retries other failures twice", () => {
    for (const error of [
      new ORPCError("INTERNAL_SERVER_ERROR"),
      new ORPCError("BAD_GATEWAY"),
      new TypeError("Failed to fetch"),
    ]) {
      assert.equal(shouldRetryQuery(0, error), true);
      assert.equal(shouldRetryQuery(1, error), true);
      assert.equal(shouldRetryQuery(2, error), false);
    }
  });

  test("is the default for every query in the browser; the server tries once", () => {
    assert.equal(createQueryClient().getDefaultOptions().queries?.retry, shouldRetryQuery);
    assert.equal(createQueryClient("server").getDefaultOptions().queries?.retry, false);
  });
});

const firstLoading = async (queryClient: QueryClient, queryKey: QueryKey) => {
  let loads = 0;
  const firstLoad = Promise.withResolvers<null>();

  const observer = new QueryObserver(queryClient, {
    queryFn: async () => {
      loads += 1;
      const load = loads;

      if (load === 1) {
        await firstLoad.promise;
      }

      return { load };
    },
    queryKey,
  });

  observer.subscribe(() => {});
  await settle();

  return {
    data: () => queryClient.getQueryData(queryKey),
    finishFirstLoad: async () => {
      firstLoad.resolve(null);
      await settle();
    },
    loads: () => loads,
  };
};

const run = async <TData, TVariables>(
  queryClient: QueryClient,
  mutation: MutationOptions<TData, Error, TVariables>,
  variables: TVariables,
) => await new MutationObserver(queryClient, mutation).mutate(variables);

const heldCall = <TData>() => {
  const call = Promise.withResolvers<TData>();

  return { call: async () => await call.promise, refuse: call.reject, resolve: call.resolve };
};

const toastsSince = (before: number) =>
  toast
    .getHistory()
    .slice(before)
    .flatMap((shown) => ("type" in shown ? [{ title: shown.title, type: shown.type }] : []));

const refusedName = async () =>
  await Promise.reject(new ORPCError("BAD_REQUEST", { message: "Names can't be empty." }));

const workspace = "acme-k3x9q0";
const recordInput = { object: "companies", recordId: "7", workspace };
const gridKey = orpc.records.list.queryKey({ input: { object: "companies", workspace } });

const cellEdit = {
  object: "companies",
  records: [{ recordId: "7", values: { name: "Acme" } }],
  workspace,
};

describe("a mutation's invalidations", () => {
  test("a write stays pending until the reads it invalidates were read again", async () => {
    const queryClient = createQueryClient();

    const detail = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals", workspace } }),
      true,
    );

    const saved = run(
      queryClient,
      orpc.fields.reorder.mutationOptions({
        mutationFn: async () => await Promise.resolve({ activityIds: [], ok: true }),
      }),
      { fields: ["a1"], object: "deals", workspace },
    );

    await settle();
    assert.equal(queryClient.isMutating(), 1, "pending: the new order isn't read yet");

    await detail.release();
    await saved;
    assert.equal(queryClient.isMutating(), 0);
    assert.equal(detail.fetches(), 1);
  });

  test("a grid's cell edit reads records again, but not the rows it wrote", async () => {
    const queryClient = createQueryClient();
    const grid = await showRead(queryClient, gridKey);
    const record = await showRead(queryClient, orpc.records.get.queryKey({ input: recordInput }));

    const activity = await showRead(
      queryClient,
      orpc.activity.list.queryKey({ input: { limit: 20, workspace } }),
    );

    const summary = await showRead(
      queryClient,
      orpc.workspaces.get.queryKey({ input: { workspace } }),
    );

    await run(
      queryClient,
      orpc.records.update.mutationOptions({
        meta: { updated: [gridKey] },
        mutationFn: async () => await Promise.resolve({ activityIds: [], records: [] }),
      }),
      cellEdit,
    );

    assert.equal(grid.fetches(), 0, "the grid keeps the rows it wrote");
    assert.equal(grid.query()?.state.isInvalidated, true, "until its next natural refetch");
    assert.deepEqual([record.fetches(), activity.fetches(), summary.fetches()], [1, 1, 0]);
  });

  test("a failed write reads what it invalidates again: the caller's reads may be out of date", async () => {
    const queryClient = createQueryClient();

    const members = await showRead(
      queryClient,
      orpc.members.list.queryKey({ input: { workspace } }),
    );

    const summary = await showRead(
      queryClient,
      orpc.workspaces.get.queryKey({ input: { workspace } }),
    );

    const keys = await showRead(queryClient, orpc.apiKeys.list.queryKey({ input: { workspace } }));
    await assert.rejects(
      run(
        queryClient,
        orpc.members.setRole.mutationOptions({
          mutationFn: async () => await Promise.reject(new ORPCError("FORBIDDEN")),
        }),
        { email: "ada@acme.com", role: "admin", workspace },
      ),
    );
    assert.deepEqual([members.fetches(), summary.fetches(), keys.fetches()], [1, 1, 0]);
  });

  test("a failed write settles without waiting for those reads, so its pending value goes at once", async () => {
    const queryClient = createQueryClient();

    const detail = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals", workspace } }),
      true,
    );

    const refused = assert.rejects(
      run(
        queryClient,
        orpc.fields.reorder.mutationOptions({
          mutationFn: async () => await Promise.reject(new ORPCError("FORBIDDEN")),
        }),
        { fields: ["a1"], object: "deals", workspace },
      ),
    );

    await settle();
    assert.equal(queryClient.isMutating(), 0, "settled while its read is still out");

    await detail.release();
    await refused;
    assert.equal(detail.fetches(), 1, "and that read still lands");
  });

  test("leaving the workspace reads nothing of it again, unless it was refused", async () => {
    const queryClient = createQueryClient();

    const members = await showRead(
      queryClient,
      orpc.members.list.queryKey({ input: { workspace } }),
    );

    const leave = async (mutationFn: () => Promise<{ left: true }>) =>
      await run(queryClient, orpc.workspaces.leave.mutationOptions({ mutationFn }), { workspace });

    await leave(async () => await Promise.resolve({ left: true }));
    assert.equal(members.fetches(), 0);
    await assert.rejects(leave(async () => await Promise.reject(new ORPCError("FORBIDDEN"))));
    assert.equal(members.fetches(), 1);
  });

  test("a dry run reads nothing again, unless it was refused", async () => {
    const queryClient = createQueryClient();
    const grid = await showRead(queryClient, gridKey);

    const counted: ImportResult = {
      dryRun: true,
      failed: 0,
      failures: [],
      inserted: 1,
      skipped: 0,
      updated: 0,
    };

    const check = async (mutationFn: () => Promise<ImportResult>) =>
      await run(
        queryClient,
        orpc.records.import.mutationOptions({ meta: { writesNothing: true }, mutationFn }),
        { dryRun: true, object: "companies", rows: [{ name: "Acme" }], workspace },
      );

    await check(async () => await Promise.resolve(counted));
    assert.equal(grid.fetches(), 0);
    await assert.rejects(check(async () => await Promise.reject(new ORPCError("FORBIDDEN"))));
    assert.equal(grid.fetches(), 1);
  });

  test("an import isn't held back by a dry run still checking: it reads again once it answers", async () => {
    const queryClient = createQueryClient();
    const grid = await showRead(queryClient, gridKey);
    const input = { object: "companies", rows: [{ name: "Acme" }], workspace };
    const [checkCall, importCall] = [heldCall<ImportResult>(), heldCall<ImportResult>()];

    const checking = run(
      queryClient,
      orpc.records.import.mutationOptions({
        meta: { writesNothing: true },
        mutationFn: checkCall.call,
      }),
      { ...input, dryRun: true },
    );

    const importing = run(
      queryClient,
      orpc.records.import.mutationOptions({ mutationFn: importCall.call }),
      input,
    );

    await settle();
    importCall.resolve({ activityIds: [], dryRun: false, inserted: 1, skipped: 0, updated: 0 });
    await importing;
    assert.equal(grid.fetches(), 1);
    checkCall.resolve({
      dryRun: true,
      failed: 0,
      failures: [],
      inserted: 1,
      skipped: 0,
      updated: 0,
    });
    await checking;
    assert.equal(grid.fetches(), 1);
  });

  test("overlapping saves of one procedure read again once, after the last answers", async () => {
    const queryClient = createQueryClient();
    const record = await showRead(queryClient, orpc.records.get.queryKey({ input: recordInput }));
    const saved = { activityIds: [], records: [{ id: "7", values: { name: "Acme" } }] };

    const save = async (mutationFn: () => Promise<typeof saved>) =>
      await run(queryClient, orpc.records.update.mutationOptions({ mutationFn }), cellEdit);

    const [firstCall, secondCall] = [heldCall<typeof saved>(), heldCall<typeof saved>()];
    const first = save(firstCall.call);
    const second = save(secondCall.call);
    await settle();
    firstCall.resolve(saved);
    await first;
    assert.equal(record.fetches(), 0, "a read now would show the second save's old value");
    secondCall.resolve(saved);
    await second;
    assert.equal(record.fetches(), 1);
  });

  test("a save reads again what it wrote into while that was on its first load", async () => {
    const queryClient = createQueryClient();
    const column = await firstLoading(queryClient, gridKey);
    await run(
      queryClient,
      orpc.records.update.mutationOptions({
        meta: { updated: [gridKey] },
        mutationFn: async () => await Promise.resolve({ activityIds: [], records: [] }),
      }),
      cellEdit,
    );
    assert.deepEqual(column.data(), { load: 2 }, "that first load may predate the save");
    await column.finishFirstLoad();
    assert.deepEqual(column.data(), { load: 2 }, "the dropped first load lands nowhere");
  });

  test("a failed write leaves such a first load to land: it wrote nothing that load predates", async () => {
    const queryClient = createQueryClient();
    const column = await firstLoading(queryClient, gridKey);

    const refused = assert.rejects(
      run(
        queryClient,
        orpc.records.update.mutationOptions({
          meta: { errorToast: false, updated: [gridKey] },
          mutationFn: async () => await Promise.reject(new ORPCError("SERVICE_UNAVAILABLE")),
        }),
        cellEdit,
      ),
    );

    await settle();
    await column.finishFirstLoad();
    await refused;
    assert.deepEqual([column.loads(), column.data()], [1, { load: 1 }]);
  });

  test("overlapping saves read such a first load again once, after the last answers", async () => {
    const queryClient = createQueryClient();
    const column = await firstLoading(queryClient, gridKey);
    const nothingWritten = { activityIds: [], records: [] };

    const save = async (mutationFn: () => Promise<typeof nothingWritten>) =>
      await run(
        queryClient,
        orpc.records.update.mutationOptions({ meta: { updated: [gridKey] }, mutationFn }),
        cellEdit,
      );

    const [firstCall, secondCall] = [
      heldCall<typeof nothingWritten>(),
      heldCall<typeof nothingWritten>(),
    ];

    const first = save(firstCall.call);
    const second = save(secondCall.call);
    await settle();
    firstCall.resolve(nothingWritten);
    await first;
    assert.equal(column.loads(), 1, "a read now may predate the second save");
    secondCall.resolve(nothingWritten);
    await second;
    assert.deepEqual([column.loads(), column.data()], [2, { load: 2 }]);
  });

  test("a grid's own rows are read again when an overlapping save of them failed", async () => {
    const queryClient = createQueryClient();
    const grid = await showRead(queryClient, gridKey);
    const nothingWritten = { activityIds: [], records: [] };

    const save = async (mutationFn: () => Promise<typeof nothingWritten>) =>
      await run(
        queryClient,
        orpc.records.update.mutationOptions({ meta: { updated: [gridKey] }, mutationFn }),
        cellEdit,
      );

    const [refusedCall, savedCall] = [
      heldCall<typeof nothingWritten>(),
      heldCall<typeof nothingWritten>(),
    ];

    const refused = save(refusedCall.call);
    const saved = save(savedCall.call);
    await settle();
    refusedCall.refuse(new ORPCError("NOT_FOUND", { message: "That record is gone." }));
    await assert.rejects(refused);
    savedCall.resolve(nothingWritten);
    await saved;
    assert.equal(grid.fetches(), 1, "the record that went leaves the grid");
  });

  test("a failure is a toast, unless the caller shows it", async () => {
    const queryClient = createQueryClient();
    const before = toast.getHistory().length;
    const input = { name: "x", object: "deals", workspace };
    await assert.rejects(
      run(queryClient, orpc.views.create.mutationOptions({ mutationFn: refusedName }), input),
    );
    await assert.rejects(
      run(
        queryClient,
        orpc.views.create.mutationOptions({ meta: { errorToast: false }, mutationFn: refusedName }),
        input,
      ),
    );
    assert.deepEqual(toastsSince(before), [{ title: "Names can't be empty.", type: "error" }]);
  });
});

const tableGone = async () =>
  await Promise.reject(
    new ORPCError("PRECONDITION_FAILED", {
      data: { reason: "table-changed" },
      message: "The table is gone from its database.",
    }),
  );

describe("a table gone from its database", () => {
  test("a read refused for it reads the objects again", async () => {
    const queryClient = createQueryClient();

    const objects = await showRead(
      queryClient,
      orpc.objects.list.queryKey({ input: { workspace } }),
    );

    await queryClient
      .query({ queryFn: tableGone, queryKey: gridKey, retry: false })
      .catch(() => null);
    await settle();
    assert.equal(objects.fetches(), 1);
  });

  test("so does a write refused for it; another refusal doesn't", async () => {
    const queryClient = createQueryClient();

    const objects = await showRead(
      queryClient,
      orpc.objects.list.queryKey({ input: { workspace } }),
    );

    const write = async (mutationFn: () => Promise<never>) =>
      await run(
        queryClient,
        orpc.records.update.mutationOptions({ meta: { errorToast: false }, mutationFn }),
        cellEdit,
      );

    await assert.rejects(write(refusedName));
    await settle();
    assert.equal(objects.fetches(), 0);
    await assert.rejects(write(tableGone));
    await settle();
    assert.equal(objects.fetches(), 1);
  });
});

const ranButNotSetUp = async () =>
  await Promise.reject(
    new ORPCError("PRECONDITION_FAILED", {
      data: { reason: "schema-ran" },
      message: "Added notes to public.deals, but its fields weren't set up.",
    }),
  );

describe("a schema change that ran without its fields set up", () => {
  test("reads the objects again", async () => {
    const queryClient = createQueryClient();

    const objects = await showRead(
      queryClient,
      orpc.objects.list.queryKey({ input: { workspace } }),
    );

    await assert.rejects(
      run(
        queryClient,
        orpc.records.update.mutationOptions({
          meta: { errorToast: false },
          mutationFn: ranButNotSetUp,
        }),
        cellEdit,
      ),
    );
    await settle();
    assert.equal(objects.fetches(), 1);
  });
});
