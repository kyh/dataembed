import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { Failure } from "@repo/contract/failure";
import { readFailureOf } from "@repo/plugin-sdk/read-state";
import { noop } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { describe, test } from "vitest";

import { ReadFallback } from "./read-fallback.tsx";
import { PageFailure } from "./route-error.tsx";

const BACK = { href: "/acme", label: "Back to home" };

describe("ReadFallback", () => {
  test("shows the loading node it is given while reading, else a skeleton", () => {
    assert.equal(
      renderToString(<ReadFallback read={{ kind: "loading" }} loading={<i>reading</i>} />),
      "<i>reading</i>",
    );
    assert.ok(
      renderToString(<ReadFallback read={{ kind: "loading" }} />).includes('data-slot="skeleton"'),
    );
  });

  test("says why a read can't show, offering Try again only where it can help", () => {
    const missing = renderToString(
      <ReadFallback read={readFailureOf({ kind: "missing", message: "Deal not found" }, noop)} />,
    );

    assert.ok(missing.startsWith("<span"));
    assert.ok(missing.includes("Deal not found"));
    assert.ok(!missing.includes("Try again"));

    const transient = renderToString(
      <ReadFallback read={readFailureOf({ kind: "transient", message: "Timed out" }, noop)} />,
    );

    assert.ok(transient.includes("Timed out"));
    assert.ok(transient.includes(">Try again</button>"));
  });
});

describe("PageFailure", () => {
  test("titles each kind of failure, and offers Try again only for a retryable one", () => {
    const pages = [
      {
        failure: { kind: "invalid", message: "Input validation failed" },
        message: "This page doesn&#x27;t exist. Check the link and try again.",
        retry: false,
        title: "Not found",
      },
      {
        failure: { kind: "missing", message: "Deal not found" },
        message: "Deal not found",
        retry: false,
        title: "Not found",
      },
      {
        failure: { kind: "blocked", message: "Waiting for an admin" },
        message: "Waiting for an admin",
        retry: false,
        title: "Not available",
      },
      {
        failure: { kind: "forbidden", message: "Admins only" },
        message: "Admins only",
        retry: false,
        title: "Not allowed",
      },
      {
        failure: { kind: "stale", message: "The table changed" },
        message: "The table changed",
        retry: true,
        title: "Out of date",
      },
      {
        failure: { kind: "transient", message: "Timed out" },
        message: "Timed out",
        retry: true,
        title: "Something went wrong",
      },
    ] satisfies readonly { failure: Failure; message: string; retry: boolean; title: string }[];

    for (const { failure, message, retry, title } of pages) {
      const html = renderToString(
        <PageFailure back={BACK} read={readFailureOf(failure, noop)} withHeader={false} />,
      );

      assert.ok(html.includes(`>${title}</p>`), failure.kind);
      assert.ok(html.includes(`>${message}</p>`), failure.kind);
      assert.equal(html.includes(">Try again</button>"), retry, failure.kind);
      assert.ok(html.includes('href="/acme"'), failure.kind);
    }
  });
});
