import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { hasMarkdownVersion, PROSE_PAGE_PATHS } from "./prose-paths";
import type { ProseBlock, ProsePage } from "./site-pages";
import {
  blockKey,
  findProsePage,
  headingAnchors,
  parseInline,
  privacyPage,
  prosePages,
  termsPage,
} from "./site-pages";

const legalPages = [privacyPage, termsPage];

/** The raw text fields of a block, inline markup included. */
const blockTexts = (block: ProseBlock): string[] => {
  if (block.kind === "list") {
    return block.items.flatMap((item) => [item.label ?? "", item.text ?? ""]);
  }
  if (block.kind === "table") {
    return [...block.columns, ...block.rows.flat()];
  }
  if (block.kind === "divider") {
    return [];
  }
  return [block.text];
};

const pageTexts = (page: ProsePage): string[] => [
  page.dateline ?? "",
  ...page.blocks.flatMap(blockTexts),
];

/** What a reader sees: every text with its markup stripped. */
const visibleTexts = (page: ProsePage): string[] =>
  pageTexts(page).map((text) =>
    parseInline(text)
      .map((span) => span.text)
      .join(""),
  );

const linkTargets = (page: ProsePage): string[] => [
  ...pageTexts(page).flatMap((text) =>
    parseInline(text).flatMap((span) => (span.kind === "link" ? [span.href] : [])),
  ),
  ...page.blocks.flatMap((block) =>
    block.kind === "list" ? block.items.flatMap((item) => (item.href ? [item.href] : [])) : [],
  ),
];

const sections = (page: ProsePage): string[] =>
  page.blocks.flatMap((block) =>
    block.kind === "heading" && block.level === undefined ? [block.text] : [],
  );

describe("hasMarkdownVersion", () => {
  test("knows every prose page's path, and only those", () => {
    assert.deepEqual(
      prosePages.map((page) => page.path),
      [...PROSE_PAGE_PATHS],
    );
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

describe("parseInline", () => {
  test("splits text into plain, strong and link spans at their offsets", () => {
    assert.deepEqual(parseInline("A **b** [c](/d) e"), [
      { kind: "text", start: 0, text: "A " },
      { kind: "strong", start: 2, text: "b" },
      { kind: "text", start: 7, text: " " },
      { href: "/d", kind: "link", start: 8, text: "c" },
      { kind: "text", start: 15, text: " e" },
    ]);
  });

  test("leaves text without markup whole", () => {
    const text = "Plain (with parentheses), a * star and a $50 cap.";
    assert.deepEqual(parseInline(text), [{ kind: "text", start: 0, text }]);
  });
});

describe("headingAnchors", () => {
  test("matches the anchor GitHub gives the same heading", () => {
    const headings = [
      "Tracking & Other Technologies",
      "1. Accounts",
      "5. Third-Party Services & Other Users",
    ].map((text): ProseBlock => ({ kind: "heading", text }));
    assert.deepEqual(
      [...headingAnchors(headings).values()],
      ["tracking--other-technologies", "1-accounts", "5-third-party-services--other-users"],
    );
  });

  test("suffixes a repeated heading in document order", () => {
    const first: ProseBlock = { kind: "heading", text: "Retention" };
    const second: ProseBlock = { kind: "heading", level: 3, text: "Retention" };
    const anchors = headingAnchors([first, { kind: "paragraph", text: "x" }, second]);
    assert.equal(anchors.get(first), "retention");
    assert.equal(anchors.get(second), "retention-1");
  });
});

describe("prose pages", () => {
  test("give every block a key no sibling shares", () => {
    for (const page of prosePages) {
      const anchors = headingAnchors(page.blocks);
      const keys = page.blocks.map((block) => blockKey(block, anchors));
      assert.equal(new Set(keys).size, keys.length, page.path);
    }
  });

  test("give every table row one cell per column", () => {
    for (const page of prosePages) {
      for (const block of page.blocks) {
        if (block.kind === "table") {
          for (const row of block.rows) {
            assert.equal(row.length, block.columns.length, `${page.path}: ${row[0] ?? ""}`);
          }
        }
      }
    }
  });
});

describe("legal pages", () => {
  test("carry the November 8, 2026 revision", () => {
    assert.equal(privacyPage.dateline, "Effective as of November 8, 2026.");
    assert.equal(termsPage.dateline, "**Version 4.0 Last revised:** November 8, 2026");
  });

  test("leave no template placeholder or drafting note behind", () => {
    for (const page of legalPages) {
      for (const text of visibleTexts(page)) {
        assert.doesNotMatch(text, /\[|\]|<mark>|INSERT|\{\{|\bCompany\b/u, text);
      }
    }
  });

  test("send every anchored link to a heading that exists", () => {
    for (const page of legalPages) {
      for (const href of linkTargets(page)) {
        const [path, anchor] = href.split("#");
        // A docs page carries its own anchors; only prose pages are checked here.
        const target = path ? findProsePage(path) : page;
        if (anchor !== undefined && target !== undefined) {
          const anchors = [...headingAnchors(target.blocks).values()];
          assert.ok(anchors.includes(anchor), `${page.path} links ${href}`);
        }
      }
    }
  });

  test("end with the General Legal credit, after a divider", () => {
    for (const page of legalPages) {
      const [rule, credit] = page.blocks.slice(-2);
      assert.equal(rule?.kind, "divider", page.path);
      assert.ok(credit?.kind === "paragraph", page.path);
      assert.match(
        credit.text,
        /^This template was prepared and made publicly available by General Legal, PC/u,
      );
    }
  });
});

describe("privacyPage", () => {
  test("keeps the template's sections, in its order", () => {
    assert.deepEqual(sections(privacyPage), [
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
    ]);
  });

  test("indexes every section by its anchor", () => {
    const at = privacyPage.blocks.findIndex(
      (block) => block.kind === "paragraph" && block.text === "**Index**",
    );
    const index = privacyPage.blocks[at + 1];
    assert.ok(index?.kind === "list");
    const anchored = [...headingAnchors(privacyPage.blocks)].flatMap(([block, anchor]) =>
      block.kind === "heading" && block.level === undefined ? [[block.text, `#${anchor}`]] : [],
    );
    assert.deepEqual(
      index.items.map((item) => [item.label, item.href]),
      anchored,
    );
  });

  test("sells and shares no category of personal information", () => {
    const [chart] = privacyPage.blocks.flatMap((block) => (block.kind === "table" ? [block] : []));
    assert.ok(chart);
    assert.match(chart.columns.at(-1) ?? "", /"sell" or "share"/u);
    for (const row of chart.rows) {
      assert.equal(row.at(-1), "None", row[0] ?? "");
    }
  });
});

describe("termsPage", () => {
  test("opens with the version's material-change notice, linking the privacy policy", () => {
    const [notice] = termsPage.blocks;
    assert.ok(notice?.kind === "paragraph");
    assert.match(notice.text, /^\*\*Version 4\.0 changes these Terms materially\.\*\* /u);
    assert.ok(notice.text.includes("](/privacy)"));
  });

  test("numbers sections 1 to 11 and their subsections in order", () => {
    let section = 0;
    let subsection = 0;
    for (const block of termsPage.blocks) {
      if (block.kind === "heading") {
        section += 1;
        subsection = 0;
        assert.ok(block.text.startsWith(`${section}. `), block.text);
      } else if (block.kind === "paragraph") {
        const numbered = /^(?<major>\d+)\.(?<minor>\d+) \*\*/u.exec(block.text);
        if (numbered) {
          subsection += 1;
          assert.equal(numbered.groups?.major, String(section), block.text);
          assert.equal(numbered.groups?.minor, String(subsection), block.text);
        }
      }
    }
    assert.equal(section, 11);
  });

  test("links the privacy policy", () => {
    assert.ok(linkTargets(termsPage).includes("/privacy"));
  });
});
