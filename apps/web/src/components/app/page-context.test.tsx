import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToString } from "react-dom/server";

import { EMPTY_PAGE_CONTEXT, PageContextValue, usePageContext } from "@repo/plugin-sdk/app";

import { joinIds, PageContextProvider, splitIds } from "./page-context";

/** What a plugin reading the SDK's page context sees. */
const Probe = () => {
  const context = usePageContext();
  return <output>{JSON.stringify(context)}</output>;
};

const shown = (html: string) =>
  JSON.parse(
    (/<output>(?<json>.*)<\/output>/u.exec(html)?.groups?.json ?? "").replaceAll("&quot;", '"'),
  );

describe("page context", () => {
  test("sections and selected records join into one value and split back", () => {
    for (const ids of [
      [],
      ["home.main"],
      ["core-home/objects", "core-home/activity"],
      ["1,2", "3"],
    ]) {
      const joined = joinIds(ids);
      assert.notEqual(joined, undefined);
      assert.deepEqual(splitIds(joined ?? "-"), ids);
    }
    assert.equal(joinIds(), undefined);
  });

  test("the empty context names no page and no sections", () => {
    assert.deepEqual(EMPTY_PAGE_CONTEXT, {
      objectId: null,
      objectSlug: null,
      page: null,
      recordId: null,
      sections: [],
      selectedRecordIds: [],
      viewId: null,
    });
  });

  test("the provider supplies the SDK's context, which plugin UI reads", () => {
    const outer = { ...EMPTY_PAGE_CONTEXT, page: "home" as const, sections: ["outside"] };
    const html = renderToString(
      <PageContextValue value={outer}>
        <PageContextProvider>
          <Probe />
        </PageContextProvider>
      </PageContextValue>,
    );
    assert.deepEqual(shown(html), EMPTY_PAGE_CONTEXT);
  });
});
