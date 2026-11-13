import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { cn } from "cn";

import { Text } from "@/components/site/text";
import { JsonLd } from "@/lib/agent/json-ld";
import type { ProseBlock, ProseListItem, ProsePage } from "@/lib/agent/site-pages";
import {
  blockKey,
  headingAnchors,
  listItemKey,
  parseInline,
  privacyPage,
  termsPage,
} from "@/lib/agent/site-pages";
import { buildProsePageGraph } from "@/lib/agent/structured-data";
import { pageMetadata, prosePageCard } from "@/lib/page-metadata";
import { SiteLink } from "@/lib/site-link";

import { Grid } from "./grid";
import { Wrapper } from "./wrapper";

/** The pages that switch between each other at the top: the legal ones. */
const LEGAL_PAGES = [privacyPage, termsPage];

const PROSE_LINK = "text-foreground hover:text-muted-foreground duration-200";

export const prosePageMetadata = (page: ProsePage): Metadata =>
  pageMetadata({
    card: prosePageCard(page),
    description: page.description,
    path: page.path,
    title: page.title,
  });

/** Prose text with its `**strong**` and `[label](href)` markup rendered as elements. */
const InlineText = ({ text }: { text: string }) =>
  parseInline(text).map((span) => {
    if (span.kind === "strong") {
      return (
        <strong key={span.start} className="text-foreground font-medium">
          {span.text}
        </strong>
      );
    }
    if (span.kind === "link") {
      return (
        <SiteLink key={span.start} href={span.href} className={PROSE_LINK}>
          {span.text}
        </SiteLink>
      );
    }
    return <Fragment key={span.start}>{span.text}</Fragment>;
  });

const ListItem = ({ item }: { item: ProseListItem }) => {
  if (item.label === undefined) {
    return (
      <li>
        <InlineText text={item.text} />
      </li>
    );
  }
  return (
    <li>
      {item.href ? (
        <SiteLink href={item.href} className={PROSE_LINK}>
          {item.label}
        </SiteLink>
      ) : (
        <span className="text-foreground">{item.label}</span>
      )}
      {item.text ? (
        <>
          {" — "}
          <InlineText text={item.text} />
        </>
      ) : null}
    </li>
  );
};

const Block = ({ block, anchor }: { block: ProseBlock; anchor?: string }) => {
  if (block.kind === "heading") {
    return block.level === 3 ? (
      <Text
        tag="h3"
        id={anchor}
        className="text-foreground mt-8 scroll-mt-32 font-medium tracking-tight"
      >
        {block.text}
      </Text>
    ) : (
      <Text
        tag="h2"
        id={anchor}
        className="text-foreground mt-14 scroll-mt-32 text-2xl font-medium tracking-tight first:mt-0"
      >
        {block.text}
      </Text>
    );
  }
  if (block.kind === "list") {
    return (
      <ul className="marker:text-muted-foreground mt-4 list-disc space-y-2 pl-5 leading-7">
        {block.items.map((item) => (
          <ListItem key={listItemKey(item)} item={item} />
        ))}
      </ul>
    );
  }
  if (block.kind === "table") {
    return (
      <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-xl border-collapse text-left text-sm leading-relaxed">
          <thead>
            <tr>
              {block.columns.map((column) => (
                <th
                  key={column}
                  scope="col"
                  className="border-border text-foreground border-b px-3 py-2 align-bottom font-medium"
                >
                  <InlineText text={column} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row) => (
              <tr key={row.join("|")} className="border-border border-b">
                {row.map((cell, index) => (
                  <td key={block.columns[index] ?? cell} className="px-3 py-2 align-top">
                    <InlineText text={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (block.kind === "divider") {
    return <hr className="border-border mt-14" />;
  }
  return (
    <Text className="mt-4 leading-7">
      <InlineText text={block.text} />
    </Text>
  );
};

const LegalSwitcher = ({ page }: { page: ProsePage }) => (
  <nav
    aria-label="Legal documents"
    className="bg-muted flex w-fit max-w-full overflow-x-auto rounded-lg p-1"
  >
    {LEGAL_PAGES.map((legal) => {
      const current = legal.path === page.path;
      return (
        <Link
          key={legal.path}
          href={legal.path}
          aria-current={current ? "page" : undefined}
          className={cn(
            "flex h-8 shrink-0 items-center rounded-md px-3 text-sm whitespace-nowrap duration-200",
            current ? "bg-card text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {legal.heading}
        </Link>
      );
    })}
  </nav>
);

export const ProsePageView = ({ page }: { page: ProsePage }) => {
  const anchors = headingAnchors(page.blocks);
  const sections = page.blocks.flatMap((block) => {
    const anchor = anchors.get(block);
    return block.kind === "heading" && block.level === undefined && anchor
      ? [{ anchor, text: block.text }]
      : [];
  });
  const legal = LEGAL_PAGES.some((legalPage) => legalPage.path === page.path);
  return (
    <>
      <JsonLd node={buildProsePageGraph(page)} />
      <section>
        <Wrapper className="pt-40 pb-12">
          <Text
            tag="h1"
            variant="displayMD"
            className="text-foreground max-w-2xl font-medium tracking-tight text-balance"
          >
            {page.heading}
          </Text>
          <Text className="text-muted-foreground mt-6 max-w-md text-pretty">
            {page.description}
          </Text>
          {legal || page.dateline ? (
            <div className="mt-12 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              {legal ? <LegalSwitcher page={page} /> : null}
              {page.dateline ? (
                <Text variant="textSM" className="text-muted-foreground">
                  <InlineText text={page.dateline} />
                </Text>
              ) : null}
            </div>
          ) : null}
        </Wrapper>
      </section>
      <section className="overflow-clip">
        <Wrapper className="py-24">
          <Grid className="gap-y-12">
            <aside className="hidden lg:col-span-3 lg:block">
              {sections.length > 0 ? (
                <nav aria-label="On this page" className="sticky top-32">
                  <p className="text-muted-foreground text-sm">On this page</p>
                  <ol className="mt-4 flex flex-col gap-3 text-sm">
                    {sections.map((section) => (
                      <li key={section.anchor}>
                        <a href={`#${section.anchor}`} className={PROSE_LINK}>
                          {section.text}
                        </a>
                      </li>
                    ))}
                  </ol>
                </nav>
              ) : null}
            </aside>
            <div className="text-muted-foreground col-span-12 lg:col-span-7 lg:col-start-5">
              {page.blocks.map((block) => (
                <Block key={blockKey(block, anchors)} anchor={anchors.get(block)} block={block} />
              ))}
            </div>
          </Grid>
        </Wrapper>
      </section>
    </>
  );
};
