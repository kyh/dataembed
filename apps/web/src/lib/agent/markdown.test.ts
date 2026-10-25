import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  renderDocMarkdown,
  renderHomeMarkdown,
  renderInline,
  renderNotFoundMarkdown,
  renderProsePageMarkdown,
} from "./markdown";
import type { ProsePage } from "./site-pages";
import { findProsePage, headingSlug, privacyPage, prosePages, termsPage } from "./site-pages";

const ORIGIN = "http://127.0.0.1:3000";

describe("renderHomeMarkdown", () => {
  const body = renderHomeMarkdown([{ title: "API", url: "/docs/api" }], ORIGIN);

  test("leads with the product name and a when-to-use section", () => {
    assert.match(body, /^# Dataembed — /u);
    assert.match(body, /\n## When to use this\n/u);
  });

  test("links every prose page and doc on the serving deployment", () => {
    for (const page of prosePages) {
      assert.ok(body.includes(`(${ORIGIN}${page.path})`), page.path);
    }
    assert.ok(body.includes(`(${ORIGIN}/docs/api)`));
  });

  test("points agents at this deployment's MCP server", () => {
    assert.ok(body.includes(`${ORIGIN}/api/mcp`));
    assert.doesNotMatch(body, /www\.dataembed\.com/u);
  });
});

describe("renderInline", () => {
  test("keeps strong text and anchors, and makes on-site links absolute", () => {
    assert.equal(
      renderInline(
        "See **this**, [the terms](/terms), [below](#index) and [mail](mailto:a@b.co).",
        ORIGIN,
      ),
      `See **this**, [the terms](${ORIGIN}/terms), [below](#index) and [mail](mailto:a@b.co).`,
    );
  });
});

describe("renderProsePageMarkdown", () => {
  test("renders the heading, summary, date and every section", () => {
    const body = renderProsePageMarkdown(privacyPage, ORIGIN);
    assert.match(body, /^# Privacy Policy\n\n> [^\n]+\n\nEffective as of October 25, 2026\.\n/u);
    for (const block of privacyPage.blocks) {
      if (block.kind === "heading") {
        const marker = block.level === 3 ? "###" : "##";
        assert.ok(body.includes(`\n${marker} ${block.text}\n`), block.text);
      }
    }
  });

  test("the privacy index links each top-level section by its GitHub heading anchor", () => {
    const body = renderProsePageMarkdown(privacyPage, ORIGIN);
    const links = [...body.matchAll(/^- \[(?<label>[^\]]+)\]\(#(?<anchor>[^)]+)\)$/gmu)];
    const sections = privacyPage.blocks.flatMap((block) =>
      block.kind === "heading" && block.level === undefined ? [block.text] : [],
    );
    assert.deepEqual(
      links.map((link) => link.groups?.label),
      sections,
    );
    for (const link of links) {
      assert.equal(link.groups?.anchor, headingSlug(link.groups?.label ?? ""));
    }
  });

  test("renders the terms' version line and numbered sections", () => {
    const body = renderProsePageMarkdown(termsPage, ORIGIN);
    assert.match(
      body,
      /^# Terms of Use\n\n> [^\n]+\n\n\*\*Version 3\.0 Last revised:\*\* October 25, 2026\n/u,
    );
    assert.ok(body.includes("\n## 1. Accounts\n"));
    assert.ok(body.includes("\n## 11. Dispute Resolution\n"));
    assert.ok(body.includes(`[dataembed.com/privacy](${ORIGIN}/privacy)`));
  });

  test("legal pages end with the General Legal credit, after a divider", () => {
    for (const page of [privacyPage, termsPage]) {
      assert.match(
        renderProsePageMarkdown(page, ORIGIN),
        /\n---\n\nThis template was prepared and made publicly available by General Legal, PC \("General Legal"\)\.[^\n]+ it is used to document\.\n\n---\n\n\[Dataembed\]/u,
        page.path,
      );
    }
  });

  test("renders subsections, plain bullets, tables and dividers", () => {
    const page: ProsePage = {
      blocks: [
        { kind: "heading", level: 3, text: "Sub" },
        {
          items: [{ text: "plain **bold** item" }, { href: "/about", label: "About" }],
          kind: "list",
        },
        { columns: ["A", "B|C"], kind: "table", rows: [["1", "[two](/terms)"]] },
        { kind: "divider" },
      ],
      description: "d",
      heading: "H",
      path: "/fixture",
      schemaType: "WebPage",
      title: "T",
    };
    const body = renderProsePageMarkdown(page, ORIGIN);
    assert.ok(body.includes("\n### Sub\n"));
    assert.ok(body.includes(`\n- plain **bold** item\n- [About](${ORIGIN}/about)\n`));
    assert.ok(
      body.includes(
        `\n| A | B\\|C |\n| --- | --- |\n| 1 | [two](${ORIGIN}/terms) |\n\n---\n\n---\n`,
      ),
    );
  });

  test("trust pages carry enough real text to stand alone", () => {
    for (const path of ["/about", "/contact", "/privacy", "/terms"]) {
      const page = findProsePage(path);
      assert.ok(page, path);
      assert.ok(renderProsePageMarkdown(page, ORIGIN).length >= 500, path);
    }
  });
});

describe("renderDocMarkdown", () => {
  test("wraps a doc body with its title and description", () => {
    const body = renderDocMarkdown(
      { description: "d", title: "T", url: "/docs/t" },
      "\nbody\n",
      ORIGIN,
    );
    assert.match(body, /^# T\n\n> d\n\nbody\n/u);
  });
});

describe("renderNotFoundMarkdown", () => {
  test("names the path and points at recovery surfaces", () => {
    const body = renderNotFoundMarkdown("/nope", ORIGIN);
    assert.ok(body.includes(`\`/nope\` does not exist on ${ORIGIN}.`));
    for (const path of ["/sitemap.xml", "/llms.txt", "/docs"]) {
      assert.ok(body.includes(`(${ORIGIN}${path})`), path);
    }
  });
});
