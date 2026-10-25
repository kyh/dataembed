import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dehydrate, hydrate, QueryClient, QueryObserver } from "@tanstack/react-query";

import { adoptPrefetched } from "./hydrate-queries";

const KEY = ["objects", "list"];

/** What the server dehydrates: the prefetched query, settled or not. */
const prefetched = async () => {
  const server = new QueryClient();
  await server.prefetchQuery({ queryFn: () => ({ objects: ["companies"] }), queryKey: KEY });
  return dehydrate(server);
};

const cached = (client: QueryClient) => client.getQueryCache().find({ queryKey: KEY });

describe("adoptPrefetched", () => {
  test("drops a placeholder another component's render left, so the prefetch hydrates", async () => {
    const client = new QueryClient();
    // A render built the query (as useQuery does) but never subscribed or fetched.
    client.getQueryCache().build(client, { queryKey: KEY });
    adoptPrefetched(client, await prefetched());
    assert.equal(cached(client), undefined);
  });

  test("keeps a query someone is subscribed to", async () => {
    const client = new QueryClient();
    const observer = new QueryObserver(client, { enabled: false, queryKey: KEY });
    const unsubscribe = observer.subscribe(() => null);
    adoptPrefetched(client, await prefetched());
    assert.ok(cached(client));
    unsubscribe();
  });

  test("keeps a query that succeeded", async () => {
    const client = new QueryClient();
    await client.prefetchQuery({ queryFn: () => ({ objects: [] }), queryKey: KEY });
    adoptPrefetched(client, await prefetched());
    // HydrationBoundary decides whether the server's copy is newer; adoptPrefetched leaves it.
    assert.deepEqual(cached(client)?.state.data, { objects: [] });
  });

  test("drops a failed query nobody watches, so the fresh prefetch hydrates in its place", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await client.prefetchQuery({
      queryFn: () => Promise.reject(new Error("No object")),
      queryKey: KEY,
    });
    assert.equal(cached(client)?.state.status, "error");
    const state = await prefetched();
    adoptPrefetched(client, state);
    assert.equal(cached(client), undefined);
    // What HydrationBoundary then does with a query that isn't in the cache.
    hydrate(client, state);
    assert.deepEqual(cached(client)?.state.data, { objects: ["companies"] });
  });

  test("keeps a failed query a mounted component is showing", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await client.prefetchQuery({
      queryFn: () => Promise.reject(new Error("No object")),
      queryKey: KEY,
    });
    const observer = new QueryObserver(client, { enabled: false, queryKey: KEY });
    const unsubscribe = observer.subscribe(() => null);
    adoptPrefetched(client, await prefetched());
    assert.equal(cached(client)?.state.status, "error");
    unsubscribe();
  });
});
