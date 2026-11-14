import { mount, settled } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Profiler, StrictMode } from "react";
import type { ReactNode } from "react";

import type { PageContext } from "@repo/plugin-sdk/app";
import { NO_PAGE, PageContextValue, usePageContext } from "@repo/plugin-sdk/app";

import { PageContextProvider, useSetPageContext } from "./page-context";

/** What a plugin reading the SDK's page context sees. */
const Probe = () => <output>{JSON.stringify(usePageContext())}</output>;

const Page = ({ context }: { context: PageContext }) => {
  useSetPageContext(context);
  return null;
};

const companies = (selectedRecordIds: string[]): PageContext => ({
  objectSlug: "companies",
  page: "object",
  selectedRecordIds,
  viewId: "view-1",
});
const DEAL: PageContext = {
  objectSlug: "deals",
  page: "record",
  recordId: "42",
  sections: ["core-record/fields"],
};
const HOME: PageContext = { page: "home", sections: ["core-home/objects"] };

/** Exactly `expected`, key for key: nothing left over from another page. */
const assertShows = (container: HTMLElement, expected: PageContext, message?: string) => {
  assert.equal(container.querySelector("output")?.textContent, JSON.stringify(expected), message);
};

const strict = (pages: ReactNode) => (
  <StrictMode>
    <PageContextProvider>
      {pages}
      <Probe />
    </PageContextProvider>
  </StrictMode>
);

describe("page context", () => {
  test("shows the page while it's mounted, republished on change, and none once it leaves", async () => {
    const { container, render } = await mount(strict(null));
    assertShows(container, NO_PAGE);
    await render(strict(<Page key="object" context={companies(["1"])} />));
    assertShows(container, companies(["1"]));
    await render(strict(<Page key="object" context={companies(["1", "2"])} />));
    assertShows(container, companies(["1", "2"]));
    await render(strict(<Page key="home" context={HOME} />));
    assertShows(container, HOME);
    await render(strict(null));
    assertShows(container, NO_PAGE);
  });

  test("a page leaving after the next one published leaves the next one shown", async () => {
    const { container, render } = await mount(
      <PageContextProvider>
        <Page key="object" context={companies(["1"])} />
        <Probe />
      </PageContextProvider>,
    );
    await render(
      <PageContextProvider>
        <Page key="object" context={companies(["1"])} />
        <Page key="record" context={DEAL} />
        <Probe />
      </PageContextProvider>,
    );
    assertShows(container, DEAL);
    await render(
      <PageContextProvider>
        <Page key="record" context={DEAL} />
        <Probe />
      </PageContextProvider>,
    );
    assertShows(container, DEAL);
  });

  test("a peek over the page shows, and the page under it shows again once it leaves", async () => {
    const pages = (selected: string[], peek: boolean) =>
      strict(
        <>
          <Page key="object" context={companies(selected)} />
          {peek ? <Page key="peek" context={DEAL} /> : null}
        </>,
      );
    const { container, render } = await mount(pages(["1"], false));
    await render(pages(["1"], true));
    assertShows(container, DEAL);
    await render(pages(["1", "2"], true));
    assertShows(container, DEAL, "the page under it republishes in its place");
    await render(pages(["1", "2"], false));
    assertShows(container, companies(["1", "2"]));
  });

  test("equal content rebuilt as a new object doesn't re-render readers", async () => {
    let renders = 0;
    const page = () => (
      <PageContextProvider>
        <Page key="object" context={companies(["1"])} />
        <Profiler
          id="reader"
          onRender={() => {
            renders += 1;
          }}
        >
          <Probe />
        </Profiler>
      </PageContextProvider>
    );
    const { render } = await mount(page());
    const before = renders;
    await render(page());
    await settled();
    // The parent's render alone: a republish would add one.
    assert.equal(renders - before, 1);
  });

  test("the provider shadows an outer value", async () => {
    const { container } = await mount(
      <PageContextValue value={companies(["outside"])}>
        <PageContextProvider>
          <Probe />
        </PageContextProvider>
      </PageContextValue>,
    );
    assertShows(container, NO_PAGE);
  });

  test("without a provider, publishing does nothing", async () => {
    const { container } = await mount(
      <>
        <Page context={DEAL} />
        <Probe />
      </>,
    );
    assertShows(container, NO_PAGE);
  });
});
