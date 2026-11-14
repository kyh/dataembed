import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { prerender } from "react-dom/static";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { Layout } from "@repo/contract/layout/layout-schema";
import { EMPTY_LAYOUT_DOC } from "@repo/contract/layout/layout-schema";
import { keepOptions, section } from "@repo/contract/layout/layout.fixture";
import { resolveLayout } from "@repo/contract/layout/resolve-layout";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import { AsideProvider } from "./aside-provider";
import { ShellAside } from "./shell-aside";

const workspace = "acme-k3x9q0";

/** A shell whose side panel is a section this build doesn't ship: it renders as unknown. */
const shellWithPanel = (): Layout => {
  const contributions = [section("test/panel", { order: 10, slot: "shell.aside", title: "Notes" })];
  const layers = { everyone: EMPTY_LAYOUT_DOC, me: EMPTY_LAYOUT_DOC };
  return {
    contributions,
    layers: {
      everyone: { customized: false, doc: EMPTY_LAYOUT_DOC },
      me: { customized: false, doc: EMPTY_LAYOUT_DOC },
    },
    object: null,
    surface: "shell",
    ...resolveLayout({ contributions, layers, parseOptions: keepOptions, surface: "shell" }),
  };
};

/** The server's HTML of a page rendered beside the side panel, and the errors it reported. */
const renderBesidePage = async (queryClient: QueryClient, docked: boolean) => {
  const errors: unknown[] = [];
  const { prelude } = await prerender(
    <QueryClientProvider client={queryClient}>
      <WorkspaceSlug value={workspace}>
        <AsideProvider defaultOpen={docked}>
          <main>The page</main>
          <ShellAside />
        </AsideProvider>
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

const prefetched = () => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(orpc.layouts.get.queryKey({ input: { surface: "shell", workspace } }), {
    layout: shellWithPanel(),
  });
  return queryClient;
};

describe("side panel", () => {
  test("a shell layout the server couldn't prefetch leaves the page rendered", async () => {
    // The prefetch failed, so the snapshot hands the panel no shell layout: its read fetches
    // through the browser link, which refuses on the server. Only the panel gives up (the client
    // renders it), not the frame around the page.
    const { errors, html } = await renderBesidePage(new QueryClient(), false);
    assert.match(html, /<main>The page<\/main>/u);
    assert.equal(errors.length, 1);
    assert.match(String(errors[0]), /browser RPC link doesn't run on the server/u);
  });

  test("left docked, the server renders it beside the page", async () => {
    const { errors, html } = await renderBesidePage(prefetched(), true);
    assert.deepEqual(errors, []);
    assert.match(html, /<aside aria-label="Notes" data-side-panel=""/u);
    assert.match(html, /class="hidden [^"]*md:flex/u, "a phone doesn't paint the dock");
  });

  test("left closed, the server renders the page alone", async () => {
    const { errors, html } = await renderBesidePage(prefetched(), false);
    assert.deepEqual(errors, []);
    assert.doesNotMatch(html, /data-side-panel/u);
  });

  test("docked while the server couldn't read the layout, its width is kept", async () => {
    const { html } = await renderBesidePage(new QueryClient(), true);
    assert.match(html, /<div aria-hidden="true" class="hidden [^"]*md:flex/u);
  });
});
