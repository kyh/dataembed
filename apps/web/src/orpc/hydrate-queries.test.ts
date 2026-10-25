import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dehydrate, QueryClient, QueryObserver } from "@tanstack/react-query";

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

  test("keeps settled queries, errors included (dropping one would refetch it forever)", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await client.prefetchQuery({
      queryFn: () => Promise.reject(new Error("No object")),
      queryKey: KEY,
    });
    assert.equal(cached(client)?.state.status, "error");
    adoptPrefetched(client, await prefetched());
    assert.equal(cached(client)?.state.status, "error");
  });
});
