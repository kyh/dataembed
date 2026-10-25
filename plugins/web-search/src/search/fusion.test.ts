import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { RRF_K, fuseRankedLists } from "./fusion";
import type { RankedList } from "./fusion";

const list = (provider: string, urls: string[]): RankedList => ({
  provider,
  results: urls.map((url) => ({ snippet: null, title: null, url })),
});

describe("fuseRankedLists", () => {
  it("scores by reciprocal rank, starting at rank 1", () => {
    const [first, second] = fuseRankedLists([], [list("exa", ["https://a.com", "https://b.com"])]);
    assert.equal(first?.score, 1 / (RRF_K + 1));
    assert.equal(second?.score, 1 / (RRF_K + 2));
  });

  it("ranks agreement between providers above a single top hit", () => {
    const fused = fuseRankedLists(
      [],
      [
        list("exa", ["https://solo.com", "https://shared.com"]),
        list("parallel", ["https://other.com", "https://www.shared.com/"]),
      ],
    );
    assert.equal(fused[0]?.url, "https://shared.com/");
    assert.equal(fused[0]?.key, "shared.com/");
    assert.deepEqual(fused[0]?.providers, ["exa", "parallel"]);
    assert.equal(fused[0]?.score, 2 / (RRF_K + 2));
    assert.equal(fused.length, 3);
  });

  it("dedupes equivalent URLs and keeps the first title and snippet", () => {
    const fused = fuseRankedLists(
      [],
      [
        {
          provider: "exa",
          results: [{ snippet: null, title: "Acme", url: "https://acme.com/#x" }],
        },
        {
          provider: "firecrawl",
          results: [
            { snippet: "  Widgets\n for all ", title: "Other", url: "http://www.acme.com" },
          ],
        },
      ],
    );
    assert.equal(fused.length, 1);
    assert.equal(fused[0]?.title, "Acme");
    assert.equal(fused[0]?.snippet, "Widgets for all");
  });

  it("counts a list once per key, at its best rank", () => {
    const fused = fuseRankedLists([], [list("exa", ["https://a.com/x", "https://a.com/x/"])]);
    assert.equal(fused.length, 1);
    assert.equal(fused[0]?.score, 1 / (RRF_K + 1));
  });

  it("keys by host in site mode", () => {
    const fused = fuseRankedLists(
      [],
      [list("exa", ["https://acme.com/about", "https://www.acme.com/pricing", "https://b.io"])],
      { keyBy: "site" },
    );
    assert.deepEqual(
      fused.map((result) => [result.key, result.url]),
      [
        ["acme.com", "https://acme.com/about"],
        ["b.io", "https://b.io/"],
      ],
    );
  });

  it("accumulates into earlier results without mutating them", () => {
    const first = fuseRankedLists([], [list("exa", ["https://a.com", "https://b.com"])]);
    const snapshot = structuredClone(first);
    const second = fuseRankedLists(first, [list("exa", ["https://b.com"])]);
    assert.deepEqual(first, snapshot);
    assert.equal(second[0]?.url, "https://b.com/");
    assert.equal(second[0]?.score, 1 / (RRF_K + 2) + 1 / (RRF_K + 1));
  });

  it("skips results that aren't web URLs", () => {
    const fused = fuseRankedLists([], [list("exa", ["mailto:x@a.com", "https://a.com"])]);
    assert.deepEqual(
      fused.map((result) => result.url),
      ["https://a.com/"],
    );
    assert.equal(fused[0]?.score, 1 / (RRF_K + 2));
  });
});
