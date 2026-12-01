import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { dehydrate, hydrate, QueryClient, QueryObserver } from "@tanstack/react-query";

import { adoptPrefetched } from "./adopt-prefetched.ts";

const KEY = ["objects", "list"];

const prefetched = async () => {
  const server = new QueryClient();
  await server.query({ queryFn: () => ({ objects: ["companies"] }), queryKey: KEY });

  return dehydrate(server);
};

const cached = (client: QueryClient) => client.getQueryCache().find({ queryKey: KEY });

describe("adoptPrefetched", () => {
  test("drops a placeholder another component's render left, so the prefetch hydrates", async () => {
    const client = new QueryClient();
    client.getQueryCache().build(client, { queryKey: KEY });
    adoptPrefetched(client, await prefetched());
    assert.equal(cached(client), undefined);
  });

  test("keeps a query someone is subscribed to", async () => {
    const client = new QueryClient();
    const observer = new QueryObserver(client, { enabled: false, queryKey: KEY });
    const unsubscribe = observer.subscribe(() => {});
    adoptPrefetched(client, await prefetched());
    assert.ok(cached(client));
    unsubscribe();
  });

  test("keeps a query that succeeded", async () => {
    const client = new QueryClient();
    await client.query({ queryFn: () => ({ objects: [] }), queryKey: KEY });
    adoptPrefetched(client, await prefetched());
    assert.deepEqual(cached(client)?.state.data, { objects: [] });
  });

  test("drops a failed query nobody watches, so the fresh prefetch hydrates in its place", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await assert.rejects(
      client.query({
        queryFn: async () => await Promise.reject(new Error("No object")),
        queryKey: KEY,
      }),
    );
    assert.equal(cached(client)?.state.status, "error");
    const state = await prefetched();
    adoptPrefetched(client, state);
    assert.equal(cached(client), undefined);
    hydrate(client, state);
    assert.deepEqual(cached(client)?.state.data, { objects: ["companies"] });
  });

  test("keeps a failed query a mounted component is showing", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await assert.rejects(
      client.query({
        queryFn: async () => await Promise.reject(new Error("No object")),
        queryKey: KEY,
      }),
    );
    const observer = new QueryObserver(client, { enabled: false, queryKey: KEY });
    const unsubscribe = observer.subscribe(() => {});
    adoptPrefetched(client, await prefetched());
    assert.equal(cached(client)?.state.status, "error");
    unsubscribe();
  });
});
