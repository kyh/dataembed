import "@repo/ui/test/browser";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { mount, settled, settledUntil } from "@repo/ui/test/client-render";
import { QueryClient, QueryClientProvider, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { ContributionBoundary } from "./contribution-boundary";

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

describe("a section's boundary", () => {
  test("Retry reads a failed query again, which a re-render alone leaves failed", async (t) => {
    t.mock.method(console, "error", () => null);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    t.after(() => {
      queryClient.clear();
    });
    let healthy = false;
    let fetches = 0;

    const read = async () => {
      fetches += 1;

      return healthy
        ? await Promise.resolve("loaded")
        : await Promise.reject(new Error("unavailable"));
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
          <Section
            read={read}
            onShown={(value) => {
              shown.push(value);
            }}
          />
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
});
