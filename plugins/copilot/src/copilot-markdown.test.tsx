import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToString } from "react-dom/server";

import type { LinkProps } from "@repo/plugin-sdk/app";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";

import { CopilotMarkdown, isAppPath } from "./copilot-markdown";

/** The host's in-app link, marked so a test can tell it from a plain one. */
const AppLink = ({ children, className, href }: LinkProps) => (
  <a data-app-link="" href={href} className={className}>
    {children}
  </a>
);

const HOST = fakeHost({ components: { ...fakeHost().components, Link: AppLink } });

const render = (markdown: string) =>
  renderToString(
    <PluginHostContext value={HOST}>
      <CopilotMarkdown streaming={false}>{markdown}</CopilotMarkdown>
    </PluginHostContext>,
  );

describe("CopilotMarkdown", () => {
  test("an in-app link is the host's (it navigates in the app); any other opens a tab", () => {
    const html = render(
      "[Acme](/acme-k3x9q0/objects/companies/42) and [docs](https://example.com/docs)",
    );
    assert.match(html, /<a data-app-link="" href="\/acme-k3x9q0\/objects\/companies\/42"/u);
    assert.match(html, /<a href="https:\/\/example\.com\/docs" target="_blank" rel="noreferrer"/u);
  });

  test("turns a remote image into a link instead of loading it", () => {
    const html = render("![x](https://attacker.example/c.png?d=1)");
    assert.doesNotMatch(html, /<img/u);
    const links = html.match(/<a [^>]*href="https:\/\/attacker\.example[^"]*"[^>]*>/gu) ?? [];
    assert.equal(links.length, 1);
    assert.match(links[0] ?? "", /target="_blank"/u);
    assert.match(links[0] ?? "", /rel="noreferrer"/u);
  });

  test("names an image link by its host when there is no alt text", () => {
    assert.match(render("![](https://cdn.example/a.png)"), />cdn\.example<\/a>/u);
  });

  test("a linked image is the link's text, not a link of its own", () => {
    const html = render("[![Acme logo](https://cdn.example/logo.png)](https://acme.example)");
    assert.doesNotMatch(html, /<img/u);
    const links = html.match(/<a [^>]*>.*?<\/a>/gu) ?? [];
    assert.equal(links.length, 1);
    assert.match(links[0] ?? "", /^<a [^>]*href="https:\/\/acme\.example\/"/u);
    assert.match(links[0] ?? "", /Acme logo/u);
    assert.doesNotMatch(html, /cdn\.example/u);
  });

  test("never loads raw HTML images either", () => {
    const html = render('<img src="https://attacker.example/p.gif" alt="p">');
    assert.doesNotMatch(html, /<img/u);
  });
});

describe("isAppPath", () => {
  test("accepts in-app paths", () => {
    assert.equal(isAppPath("/acme-k3x9q0/objects/companies/1"), true);
    assert.equal(isAppPath("/acme-k3x9q0/objects/deals?view=1#top"), true);
  });

  test("rejects other hosts, however they are spelled", () => {
    assert.equal(isAppPath("/\\evil.com"), false);
    assert.equal(isAppPath("//evil.com"), false);
    assert.equal(isAppPath("/\t/evil.com"), false);
    assert.equal(isAppPath("https://evil.com"), false);
    assert.equal(isAppPath("objects/companies"), false);
  });
});
