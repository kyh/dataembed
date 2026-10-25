// First: sets DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true, which page fetches must not inherit.
import "../testing/test-env";

import assert from "node:assert/strict";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, describe, test } from "node:test";
import { gzipSync } from "node:zlib";

import { z } from "zod";

import { env } from "../env";
import { fetchPage } from "./fetch-page";
import { readableTextOfHtml } from "./readable-text";

/**
 * `fetchPage` against a local HTTP server: redirects (followed and re-vetted per hop), content
 * types, compression, charsets, caps and deadlines, and the SSRF guard. The server listens on
 * every loopback address so a redirect to 127.0.0.2 is reachable unless the guard refuses it.
 */

const ARTICLE = `<p>${"Acme builds rockets for small satellites. ".repeat(12)}</p>`;

const PAGE = `<!doctype html><html><head><title>Acme &amp; Co</title>
<style>.x{color:red}</style><script>window.secret = "do-not-leak";</script></head>
<body><nav>Home | Pricing | Login</nav>
<article><h1>About Acme</h1>${ARTICLE}<aside>Related: other companies</aside></article>
<footer>© 2026 Acme</footer></body></html>`;

type Route = (request: IncomingMessage, response: ServerResponse) => void;

const routes = new Map<string, Route>(
  Object.entries({
    "/big": (_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(`<p>${"word ".repeat(1_000_000)}</p>`);
    },
    "/gzip": (_request, response) => {
      response.writeHead(200, { "content-encoding": "gzip", "content-type": "text/html" });
      response.end(gzipSync(PAGE));
    },
    "/latin1": (_request, response) => {
      response.writeHead(200, { "content-type": "text/html; charset=iso-8859-1" });
      response.end(Buffer.from("<title>Café</title><p>Crème brûlée</p>", "latin1"));
    },
    "/loop": (_request, response) => {
      response.writeHead(302, { location: "/loop" });
      response.end();
    },
    "/missing": (_request, response) => {
      response.writeHead(404, { "content-type": "text/html" });
      response.end("<p>Not found</p>");
    },
    "/page": (_request, response) => {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(PAGE);
    },
    "/pdf": (_request, response) => {
      response.writeHead(200, { "content-type": "application/pdf" });
      response.end("%PDF-1.7");
    },
    "/plain": (_request, response) => {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("line one\n\n   line   two  ");
    },
    "/redirect": (_request, response) => {
      response.writeHead(301, { location: "/page" });
      response.end();
    },
    "/slow": () => {
      // Never answers: the deadline must end the fetch.
    },
  } satisfies Record<string, Route>),
);

describe("fetchPage", () => {
  let server: Server;
  let port = 0;
  const url = (path: string, host = "127.0.0.1") => `http://${host}:${port}${path}`;
  const open = { allowPrivateHosts: true };

  before(async () => {
    server = createServer((request, response) => {
      const route = routes.get(new URL(request.url ?? "/", "http://x").pathname);
      if (route) {
        route(request, response);
        return;
      }
      response.writeHead(302, { location: url("/page", "127.0.0.2") });
      response.end();
    });
    server.listen(0, "0.0.0.0");
    await once(server, "listening");
    ({ port } = z.object({ port: z.number() }).parse(server.address()));
  });

  after(() => {
    server.closeAllConnections();
    server.close();
  });

  test("returns the title and the article text, without scripts or page chrome", async () => {
    const page = await fetchPage(url("/page"), open);
    assert.ok(page);
    assert.equal(page.title, "Acme & Co");
    assert.equal(page.url, url("/page"));
    assert.match(page.text, /^About Acme\nAcme builds rockets/u);
    for (const hidden of ["do-not-leak", "color:red", "Pricing", "Related:", "© 2026"]) {
      assert.ok(!page.text.includes(hidden), `"${hidden}" should be stripped`);
    }
  });

  test("follows redirects and reports the final URL", async () => {
    const page = await fetchPage(url("/redirect"), open);
    assert.equal(page?.url, url("/page"));
  });

  test("gives up after five redirects", async () => {
    assert.equal(await fetchPage(url("/loop"), open), null);
  });

  test("re-vets every redirect target", async () => {
    const reachable = await fetchPage(url("/elsewhere"), open);
    assert.equal(reachable?.url, url("/page", "127.0.0.2"));
    const onlyFirstHost = { isAllowedAddress: (address: string) => address === "127.0.0.1" };
    assert.equal(await fetchPage(url("/elsewhere"), onlyFirstHost), null);
    assert.ok(await fetchPage(url("/redirect"), onlyFirstHost));
  });

  test("blocks private and loopback hosts unless allowed", async () => {
    // The data-source flag is on in this process, yet a fetch without options stays guarded.
    assert.equal(env.DATA_SOURCE_ALLOW_PRIVATE_HOSTS, true);
    assert.equal(await fetchPage(url("/page")), null);
    const guarded = { allowPrivateHosts: false };
    assert.equal(await fetchPage(url("/page"), guarded), null);
    assert.equal(await fetchPage(url("/page", "localhost"), guarded), null);
    assert.equal(await fetchPage(`http://[::1]:${port}/page`, guarded), null);
    assert.equal(await fetchPage("http://169.254.169.254/latest/meta-data/", guarded), null);
  });

  test("refuses other protocols and URLs with credentials", async () => {
    assert.equal(await fetchPage("file:///etc/passwd", open), null);
    assert.equal(await fetchPage("ftp://127.0.0.1/", open), null);
    assert.equal(await fetchPage(url("/page").replace("//", "//user:pass@"), open), null);
    assert.equal(await fetchPage("not a url", open), null);
  });

  test("reads HTML and plain text only, and only successful responses", async () => {
    assert.equal(await fetchPage(url("/pdf"), open), null);
    assert.equal(await fetchPage(url("/missing"), open), null);
    const plain = await fetchPage(url("/plain"), open);
    assert.deepEqual(plain, { text: "line one\nline two", title: null, url: url("/plain") });
  });

  test("decompresses gzip and decodes the declared charset", async () => {
    const gzipped = await fetchPage(url("/gzip"), open);
    assert.equal(gzipped?.title, "Acme & Co");
    const latin1 = await fetchPage(url("/latin1"), open);
    assert.equal(latin1?.title, "Café");
    assert.equal(latin1?.text, "Crème brûlée");
  });

  test("caps the bytes read and the characters returned", async () => {
    const capped = await fetchPage(url("/big"), { ...open, maxBytes: 10_000, maxChars: 500_000 });
    assert.ok(capped);
    assert.ok(capped.text.length <= 10_000, `${capped.text.length} chars`);
    const short = await fetchPage(url("/page"), { ...open, maxChars: 40 });
    assert.ok(short && short.text.length <= 40);
    assert.ok(!short.text.endsWith(" "));
  });

  test("ends at the deadline or when the caller aborts", async () => {
    const started = Date.now();
    assert.equal(await fetchPage(url("/slow"), { ...open, timeoutMs: 200 }), null);
    assert.ok(Date.now() - started < 2000);
    const controller = new AbortController();
    const pending = fetchPage(url("/slow"), { ...open, signal: controller.signal });
    controller.abort();
    assert.equal(await pending, null);
  });
});

describe("readableTextOfHtml", () => {
  test("decodes entities and keeps one block per line", () => {
    const { text, title } = readableTextOfHtml(
      "<title> A&nbsp;&#8211;&#x2014; B </title><div>One &lt;two&gt;</div><p>Three&hellip; &bogus;</p>",
    );
    assert.equal(title, "A –— B");
    assert.equal(text, "One <two>\nThree… &bogus;");
  });

  test("falls back to the whole body when no article has enough text", () => {
    const { text } = readableTextOfHtml(
      "<header>Site</header><article>Short</article><p>Body text</p><nav>Menu</nav>",
    );
    assert.equal(text, "Short\nBody text");
  });
});
