import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { prerender } from "react-dom/static";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { WorkspaceSlug } from "@/components/app/workspace-provider";

import { ShellAside } from "./shell-aside";

/** The server's HTML of a page rendered beside the side panel, and the errors it reported. */
const renderBesidePage = async (queryClient: QueryClient) => {
  const errors: unknown[] = [];
  const { prelude } = await prerender(
    <QueryClientProvider client={queryClient}>
      <WorkspaceSlug value="acme-k3x9q0">
        <main>The page</main>
        <ShellAside />
      </WorkspaceSlug>
    </QueryClientProvider>,
    {
      onError: (error) => {
        errors.push(error);
      },
    },
  );
  return { errors, html: await new Response(prelude).text() };
};

describe("side panel", () => {
  test("a shell layout the server couldn't prefetch leaves the page rendered", async () => {
    // The prefetch failed, so the snapshot hands the panel no shell layout: its read fetches
    // through the browser link, which refuses on the server. Only the panel gives up (the client
    // renders it), not the frame around the page.
    const { errors, html } = await renderBesidePage(new QueryClient());
    assert.match(html, /<main>The page<\/main>/u);
    assert.equal(errors.length, 1);
    assert.match(String(errors[0]), /browser RPC link doesn't run on the server/u);
  });
});
