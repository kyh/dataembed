import { mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createContext, lazy, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider, useSuspenseQuery } from "@tanstack/react-query";

import { ContributionBoundary } from "./contribution-boundary";

/** A section that reads with `read`, and says what it shows. */
const Section = ({
  onShown,
  read,
}: {
  onShown: (value: string) => void;
  read: () => Promise<string>;
}) => {
  const { data } = useSuspenseQuery({ queryFn: read, queryKey: ["section"] });
  useEffect(() => {
    onShown(data);
  }, [data, onShown]);
  return null;
};

const Board = () => <p>The board</p>;

const PageState = createContext(0);

/** The page's state above a boundary, as the page context is: its changes reach every boundary. */
const PageFrame = ({
  children,
  expose,
}: {
  children: ReactNode;
  expose: (change: (state: number) => void) => void;
}) => {
  const [state, setState] = useState(0);
  useEffect(() => {
    expose(setState);
  }, [expose]);
  return <PageState value={state}>{children}</PageState>;
};

describe("a section's boundary", () => {
  test("Retry reads a failed query again, which a re-render alone leaves failed", async (t) => {
    t.mock.method(console, "error", () => null);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    t.after(() => queryClient.clear());
    let healthy = false;
    let fetches = 0;
    const read = () => {
      fetches += 1;
      return healthy ? Promise.resolve("loaded") : Promise.reject(new Error("unavailable"));
    };
    const shown: string[] = [];
    const retries: (() => void)[] = [];
    await mount(
      <QueryClientProvider client={queryClient}>
        <ContributionBoundary
          id="core-home/activity"
          title="Recent activity"
          fallback={({ retry }) => {
            retries.push(retry);
            return null;
          }}
        >
          <Section read={read} onShown={(value) => shown.push(value)} />
        </ContributionBoundary>
      </QueryClientProvider>,
    );
    await settledUntil(() => retries.length > 0);
    assert.equal(fetches, 1);

    healthy = true;
    await settled(() => retries.at(-1)?.());
    await settledUntil(() => shown.length > 0);
    assert.equal(fetches, 2);
    assert.deepEqual(shown, ["loaded"]);
  });

  test("a change above a lazy section that hasn't hydrated swaps its server HTML for `loading`", async () => {
    const code = Promise.withResolvers<{ default: typeof Board }>();
    const LazyBoard = lazy(() => code.promise);
    const frame = Promise.withResolvers<(state: number) => void>();
    const page = (section: ReactNode) => (
      <PageFrame expose={frame.resolve}>
        <ContributionBoundary id="kanban/board" loading={<p>The tabs</p>} title="Board">
          {section}
        </ContributionBoundary>
      </PageFrame>
    );

    const container = document.createElement("div");
    container.innerHTML = renderToString(page(<Board />));
    await settled(() => {
      hydrateRoot(container, page(<LazyBoard />));
    });
    assert.equal(container.textContent, "The board", "the server's HTML stays while it can");

    const change = await frame.promise;
    await settled(() => change(1));
    assert.equal(container.textContent, "The tabs");

    await settled(() => code.resolve({ default: Board }));
    await settledUntil(() => container.textContent === "The board");
  });
});
