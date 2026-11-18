import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { describe, test } from "node:test";
import { frontmatter } from "fumadocs-core/content/md/frontmatter";
import { getTableOfContents } from "fumadocs-core/content/toc";
import { register } from "fumadocs-mdx/node";
import { z } from "zod";

import { renderLlmsTxt } from "./llms-txt";
import { renderHomeMarkdown, renderProsePageMarkdown } from "./markdown";
import { hasMarkdownVersion, PROSE_PAGE_PATHS } from "./prose-paths";

const ORIGIN = "http://127.0.0.1:3000";

// The pages as the routes load them: content/pages compiled with source.config.ts.
register();
const { getSitePages, prosePages } = await import("../source");

const pages = await Promise.all(
  prosePages
    .getPages()
    .toSorted((a, b) => a.url.localeCompare(b.url))
    .map(async (page) => {
      const { content } = frontmatter(await page.data.getText("raw"));
      const toc = getTableOfContents(content);
      return {
        anchors: toc.map((item) => item.url),
        content,
        data: page.data,
        // What `/api/markdown` serves for the page.
        markdown: renderProsePageMarkdown(page.data, await page.data.getText("processed"), ORIGIN),
        path: page.url,
        // Remark, unlike the MDX compiler, gives each title as its text.
        sections: toc.flatMap((item) =>
          item.depth === 2 ? [[z.string().parse(item.title), item.url]] : [],
        ),
      };
    }),
);

const pageAt = (path: string) => {
  const page = pages.find((candidate) => candidate.path === path);
  assert.ok(page, path);
  return page;
};

const privacy = pageAt("/privacy");
const terms = pageAt("/terms");
const legalPages = [privacy, terms];

const LINK = /\[(?<label>[^\]]+)\]\((?<href>[^)\s]+)\)/gu;

const paragraphs = (content: string) => content.trim().split(/\n{2,}/u);

/** A GFM table's rows, each as its cells. */
const tables = (content: string): string[][][] =>
  paragraphs(content)
    .filter((block) => block.startsWith("|"))
    .map((table) =>
      table.split("\n").map((row) =>
        row
          .slice(1, -1)
          .split(/(?<!\\)\|/u)
          .map((cell) => cell.trim()),
      ),
    );

describe("hasMarkdownVersion", () => {
  test("knows every prose page's path, and only those", () => {
    // The loaded pages come from generated code (`.source`), which lags a file added since.
    const files = readdirSync(new URL("../../../content/pages/", import.meta.url))
      .map((file) => `/${file.replace(/\.mdx$/u, "")}`)
      .toSorted();
    assert.deepEqual(
      pages.map((page) => page.path),
      files,
      "content/pages differs from the generated source: run fumadocs-mdx",
    );
    assert.deepEqual(files, [...PROSE_PAGE_PATHS]);
  });

  test("covers the home page, the prose pages and the docs", () => {
    for (const path of ["/", "/about", "/contact", "/privacy", "/terms", "/docs", "/docs/api"]) {
      assert.equal(hasMarkdownVersion(path), true, path);
    }
  });

  test("leaves the app and sign-in pages to HTML", () => {
    for (const path of [
      "/auth/login",
      "/workspaces",
      "/acme-k3x9q0",
      "/acme-k3x9q0/objects/companies",
      "/acme-k3x9q0/settings/ai",
      "/docsx",
    ]) {
      assert.equal(hasMarkdownVersion(path), false, path);
    }
  });
});

describe("prose pages", () => {
  test("hold no MDX expression or element, which agents would read as written", () => {
    for (const page of pages) {
      assert.doesNotMatch(page.content, /[{}<>]/u, page.path);
    }
  });

  test("give every table row one cell per column", () => {
    for (const page of pages) {
      for (const [columns, ...rows] of tables(page.content)) {
        for (const row of rows) {
          assert.equal(row.length, columns?.length, `${page.path}: ${row[0] ?? ""}`);
        }
      }
    }
  });

  test("carry enough real text to stand alone", () => {
    for (const page of pages) {
      assert.ok(page.content.length >= 500, page.path);
    }
  });

  test("write every address as a link, which GFM would autolink in their HTML only", () => {
    for (const page of pages) {
      assert.doesNotMatch(
        page.content.replaceAll(LINK, ""),
        /\bwww\.|https?:\/\/|[\w.+-]+@[\w-]+\.\w/u,
        page.path,
      );
    }
  });

  test("link on-site only to a prose page or the docs", () => {
    for (const page of pages) {
      for (const match of page.content.matchAll(LINK)) {
        const [path = ""] = (match.groups?.href ?? "").split("#");
        if (path.startsWith("/")) {
          assert.ok(
            PROSE_PAGE_PATHS.some((prose) => prose === path) || path.startsWith("/docs"),
            `${page.path} links ${path}`,
          );
        }
      }
    }
  });
});

describe("prose pages' Markdown", () => {
  test("gives no heading an explicit id, which agents would read as written", () => {
    for (const page of pages) {
      assert.doesNotMatch(page.markdown, /^#.*\[#[^\]]+\]\s*$/mu, page.path);
    }
  });

  test("is listed on the Markdown home page and in llms.txt", () => {
    const listings = [
      renderHomeMarkdown(getSitePages(), ORIGIN),
      renderLlmsTxt(getSitePages(), ORIGIN),
    ];
    for (const listing of listings) {
      for (const path of PROSE_PAGE_PATHS) {
        assert.ok(listing.includes(`](${ORIGIN}${path})`), path);
      }
    }
  });
});

describe("legal pages", () => {
  test("carry their latest revisions: privacy November 17, terms November 8", () => {
    assert.deepEqual(privacy.data.dateline, { text: "Effective as of November 17, 2026." });
    assert.deepEqual(terms.data.dateline, {
      label: "Version 4.0 Last revised:",
      text: "November 8, 2026",
    });
  });

  test("leave no template placeholder or drafting note behind", () => {
    for (const page of legalPages) {
      const visible = page.content.replaceAll(LINK, "$<label>");
      assert.doesNotMatch(visible, /\[|\]|INSERT|\bCompany\b/u, page.path);
    }
  });

  test("send every anchored link to a heading that exists", () => {
    for (const page of legalPages) {
      for (const match of page.content.matchAll(LINK)) {
        const [path, anchor] = (match.groups?.href ?? "").split("#");
        // A docs page carries its own anchors; only prose pages are checked here.
        const target = path ? pages.find((candidate) => candidate.path === path) : page;
        if (anchor !== undefined && target !== undefined) {
          assert.ok(target.anchors.includes(`#${anchor}`), `${page.path} links ${match[0]}`);
        }
      }
    }
  });

  test("end with the General Legal credit, after a divider", () => {
    for (const page of legalPages) {
      const [rule, credit] = paragraphs(page.content).slice(-2);
      assert.equal(rule, "---", page.path);
      assert.match(
        credit ?? "",
        /^This template was prepared and made publicly available by General Legal, PC/u,
      );
    }
  });

  test("keep the credit after a divider in their Markdown, before the footer", () => {
    for (const page of legalPages) {
      assert.match(
        page.markdown,
        /\n---\n\nThis template was prepared and made publicly available by General Legal, PC \("General Legal"\)\.[^\n]+ it is used to document\.\n\n---\n\n\[Dataembed\]/u,
        page.path,
      );
    }
  });
});

describe("privacy policy", () => {
  test("keeps the template's sections, in its order", () => {
    assert.deepEqual(
      privacy.sections.map(([title]) => title),
      [
        "Personal information we collect",
        "Tracking & Other Technologies",
        "How we use your personal information",
        "Retention",
        "How we share your personal information",
        "Your choices",
        "Other sites and services",
        "Security",
        "International data transfer",
        "Children",
        "Changes to this Privacy Policy",
        "How to contact us",
        "State privacy rights notice",
        "Notice to European users",
      ],
    );
  });

  test("indexes every section by its anchor", () => {
    const blocks = paragraphs(privacy.content);
    const index = blocks[blocks.indexOf("**Index**") + 1] ?? "";
    assert.deepEqual(
      [...index.matchAll(LINK)].map((match) => [match.groups?.label, match.groups?.href]),
      privacy.sections,
    );
  });

  test("sells and shares no category of personal information", () => {
    const [chart] = tables(privacy.content);
    assert.ok(chart);
    const [columns, , ...rows] = chart;
    assert.match(columns?.at(-1) ?? "", /"sell" or "share"/u);
    for (const row of rows) {
      assert.equal(row.at(-1), "None", row[0] ?? "");
    }
  });

  test("renders its heading, summary, date and sections as Markdown", () => {
    const body = privacy.markdown;
    assert.match(body, /^# Privacy Policy\n\n> [^\n]+\n\nEffective as of November 17, 2026\.\n/u);
    assert.ok(body.includes("\n## Notice to European users\n\n### General\n"));
  });
});

describe("terms of use", () => {
  test("open with the version's material-change notice, linking the privacy policy", () => {
    const [notice = ""] = paragraphs(terms.content);
    assert.match(notice, /^\*\*Version 4\.0 changes these Terms materially\.\*\* /u);
    assert.ok(notice.includes("](/privacy)"));
  });

  test("number sections 1 to 11 and their subsections in order", () => {
    let section = 0;
    let subsection = 0;
    for (const block of paragraphs(terms.content)) {
      const heading = /^## (?<text>.+)$/u.exec(block)?.groups?.text;
      if (heading) {
        section += 1;
        subsection = 0;
        assert.ok(heading.startsWith(`${section}. `), heading);
      }
      const numbered = /^(?<major>\d+)\.(?<minor>\d+) \*\*/u.exec(block);
      if (numbered) {
        subsection += 1;
        assert.equal(numbered.groups?.major, String(section), block);
        assert.equal(numbered.groups?.minor, String(subsection), block);
      }
    }
    assert.equal(section, 11);
  });

  test("render their version line and make on-site links absolute", () => {
    const body = terms.markdown;
    assert.match(
      body,
      /^# Terms of Use\n\n> [^\n]+\n\n\*\*Version 4\.0 Last revised:\*\* November 8, 2026\n/u,
    );
    assert.ok(body.includes("\n## 1. Accounts\n"));
    assert.ok(body.includes(`[dataembed.com/privacy](${ORIGIN}/privacy)`));
    assert.ok(body.includes(`(${ORIGIN}/privacy#tracking--other-technologies)`));
  });
});
