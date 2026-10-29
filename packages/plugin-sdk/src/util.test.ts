import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, it } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { makeAttribute } from "./testing";
import {
  coerceBoolean,
  coerceDate,
  coerceNumber,
  coerceOption,
  coerceText,
  findWebIdentityAttribute,
  mapWithConcurrency,
  parseWebUrl,
} from "./util";

describe("parseWebUrl", () => {
  it("reads http(s) URLs and bare domains, keeping the scheme it was given", () => {
    assert.equal(parseWebUrl("acme.com")?.toString(), "https://acme.com/");
    assert.equal(parseWebUrl(" http://acme.com/about ")?.toString(), "http://acme.com/about");
  });

  it("refuses anything that isn't a web address", () => {
    for (const input of ["", "mailto:hi@acme.com", "ftp://acme.com/file", "localhost", "a b"]) {
      assert.equal(parseWebUrl(input), null, input);
    }
  });
});

describe("findWebIdentityAttribute", () => {
  const readable = { writableOnly: false };
  const writable = { writableOnly: true };

  it("prefers a url attribute with a website-like slug, then the first url attribute", () => {
    const linkedin = makeAttribute({ position: 1, slug: "linkedin", type: "url" });
    const website = makeAttribute({ position: 2, slug: "website", type: "url" });
    const twitter = makeAttribute({ position: 3, slug: "twitter", type: "url" });
    assert.equal(findWebIdentityAttribute([linkedin, website], readable), website);
    assert.equal(findWebIdentityAttribute([twitter, linkedin], readable), linkedin);
  });

  it("falls back to a text attribute slugged like a website, and ignores other text", () => {
    const domain = makeAttribute({ slug: "domain" });
    assert.equal(findWebIdentityAttribute([domain], readable), domain);
    assert.equal(findWebIdentityAttribute([makeAttribute({ slug: "notes" })], readable), null);
  });

  it("skips lists and missing columns, and read-only ones only when writing", () => {
    const list = makeAttribute({ isArray: true, slug: "website", type: "url" });
    const missing = makeAttribute({ drift: "missing", slug: "website", type: "url" });
    assert.equal(findWebIdentityAttribute([list, missing], readable), null);
    const readOnly = makeAttribute({
      isReadOnly: true,
      slug: "website",
      type: "url",
      writable: { create: false, update: false },
    });
    assert.equal(findWebIdentityAttribute([readOnly], readable), readOnly);
    assert.equal(findWebIdentityAttribute([readOnly], writable), null);
  });
});

describe("coercion", () => {
  it("reads text that isn't blank, trimmed", () => {
    assert.equal(coerceText("  Acme  "), "Acme");
    for (const raw of ["", "   ", 42, null, true]) {
      assert.equal(coerceText(raw), null, String(raw));
    }
  });

  it("reads an option by its value or label, in any case", () => {
    const stages = [
      { label: "Closed won", value: "won" },
      { label: "Closed lost", value: "lost" },
    ];
    assert.equal(coerceOption(" WON ", stages), "won");
    assert.equal(coerceOption("closed lost", stages), "lost");
    assert.equal(coerceOption("warm", stages), null);
  });

  it("reads numbers, from text too, and nothing that isn't one", () => {
    assert.equal(coerceNumber(42), 42);
    assert.equal(coerceNumber(" 1,200 "), 1200);
    for (const raw of ["", "   ", "twelve", "1e400", null, true]) {
      assert.equal(coerceNumber(raw), null, String(raw));
    }
  });

  it("reads yes and no", () => {
    assert.equal(coerceBoolean(true), true);
    assert.equal(coerceBoolean(" Yes "), true);
    assert.equal(coerceBoolean("FALSE"), false);
    assert.equal(coerceBoolean("maybe"), null);
    assert.equal(coerceBoolean(1), null);
  });

  it("reads a real calendar day at the start of the text", () => {
    assert.equal(coerceDate(" 2025-01-31 "), "2025-01-31");
    assert.equal(coerceDate("2025-01-31T09:30:00Z"), "2025-01-31");
    assert.equal(coerceDate("2025-02-30"), null);
    assert.equal(coerceDate("31/01/2025"), null);
    assert.equal(coerceDate("2024-02-29"), "2024-02-29");
    assert.equal(coerceDate("0050-01-01"), "0050-01-01");
  });
});

/** A call held until the test opens its gate. */
const gate = () => {
  const target = new EventTarget();
  const opened = once(target, "open");
  return { open: () => target.dispatchEvent(new Event("open")), opened };
};

/** Tracks when `promise` settles, without handling its outcome. */
const watch = <T>(promise: Promise<T>) => {
  const state = { settled: false };
  const watched = (async () => {
    try {
      return await promise;
    } finally {
      state.settled = true;
    }
  })();
  return { state, watched };
};

describe("mapWithConcurrency", () => {
  it("maps in input order with at most `limit` calls in flight", async () => {
    let inFlight = 0;
    let peak = 0;
    const results = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await settle();
      inFlight -= 1;
      return item * 10;
    });
    assert.deepEqual(results, [10, 20, 30, 40, 50, 60, 70]);
    assert.equal(peak, 3);
  });

  it("starts nothing more after a call fails, and rejects once the calls in flight settle", async () => {
    const started: number[] = [];
    const finished: number[] = [];
    const gates = [gate(), gate()];
    const { state, watched } = watch(
      mapWithConcurrency([0, 1, 2, 3, 4, 5], 3, async (item) => {
        started.push(item);
        if (item === 0) {
          throw new Error("item 0 failed");
        }
        await gates[item - 1]?.opened;
        finished.push(item);
        return item;
      }),
    );

    await settle();
    assert.deepEqual(started, [0, 1, 2]);
    assert.equal(state.settled, false);
    gates[0]?.open();
    await settle();
    assert.deepEqual(finished, [1]);
    assert.equal(state.settled, false);
    gates[1]?.open();
    await assert.rejects(watched, { message: "item 0 failed" });
    assert.deepEqual(finished, [1, 2]);
    assert.deepEqual(started, [0, 1, 2]);
  });

  it("rejects with the first failure when several calls fail", async () => {
    const later = gate();
    const mapped = watch(
      mapWithConcurrency([0, 1, 2], 3, async (item) => {
        if (item === 1) {
          throw new Error("item 1 failed first");
        }
        await later.opened;
        throw new Error(`item ${item} failed later`);
      }),
    );
    await settle();
    later.open();
    await assert.rejects(mapped.watched, { message: "item 1 failed first" });
  });
});
