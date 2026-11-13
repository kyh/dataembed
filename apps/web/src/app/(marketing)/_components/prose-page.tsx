import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";

import { JsonLd } from "@/lib/agent/json-ld";
import type { ProseBlock, ProseListItem, ProsePage } from "@/lib/agent/site-pages";
import { blockKey, headingAnchors, listItemKey, parseInline } from "@/lib/agent/site-pages";
import { buildProsePageGraph } from "@/lib/agent/structured-data";
import { pageMetadata, prosePageCard } from "@/lib/page-metadata";
import { SiteLink } from "@/lib/site-link";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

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
        <strong key={span.start} className="font-medium text-white">
          {span.text}
        </strong>
      );
    }
    if (span.kind === "link") {
      return (
        <SiteLink
          key={span.start}
          href={span.href}
          className="border-b border-white text-white transition-colors duration-200 hover:border-accent-300 hover:text-accent-300"
        >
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
        <SiteLink
          href={item.href}
          className="border-b border-white text-white transition-colors duration-200 hover:border-accent-300 hover:text-accent-300"
        >
          {item.label}
        </SiteLink>
      ) : (
        <span className="text-white">{item.label}</span>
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
        variant="textBase"
        id={anchor}
        className="mt-8 scroll-mt-32 font-medium text-white"
      >
        {block.text}
      </Text>
    ) : (
      <Text
        tag="h2"
        variant="textLG"
        id={anchor}
        className="mt-10 scroll-mt-32 font-medium text-white"
      >
        {block.text}
      </Text>
    );
  }
  if (block.kind === "list") {
    return (
      <ul className="text-base-400 marker:text-accent-300 mt-3 space-y-2 pl-5 leading-relaxed [list-style-type:'///']">
        {block.items.map((item) => (
          <ListItem key={listItemKey(item)} item={item} />
        ))}
      </ul>
    );
  }
  if (block.kind === "table") {
    return (
      <div className="mt-4 overflow-x-auto">
        <table className="text-base-400 w-full min-w-xl border-collapse text-left text-sm leading-relaxed">
          <thead>
            <tr>
              {block.columns.map((column) => (
                <th
                  key={column}
                  scope="col"
                  className="border-base-800 border-b px-3 py-2 align-bottom font-medium text-white"
                >
                  <InlineText text={column} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row) => (
              <tr key={row.join("|")} className="border-base-800 border-b">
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
    return <hr className="border-base-800 mt-10" />;
  }
  return (
    <Text tag="p" variant="textBase" className="text-base-400 mt-3 leading-relaxed">
      <InlineText text={block.text} />
    </Text>
  );
};

export const ProsePageView = ({ page }: { page: ProsePage }) => {
  const anchors = headingAnchors(page.blocks);
  return (
    <>
      <JsonLd node={buildProsePageGraph(page)} />
      <section>
        <Wrapper variant="standard" className="relative overflow-hidden pt-48 pb-12">
          <StripesBG
            variant="base"
            className="border-base-800 absolute inset-0 -mx-px h-24 border-b p-20"
          />
          <div className="mx-auto max-w-xl text-balance">
            <nav aria-label="Breadcrumb">
              <ol className="text-base-400 flex items-center gap-x-2 text-xs">
                <li>
                  <Link href="/" className="hover:text-accent-300">
                    Home
                  </Link>
                </li>
                <li aria-hidden="true">
                  <ChevronRightIcon className="size-4" />
                </li>
                <li aria-current="page" className="text-accent-300">
                  {page.heading}
                </li>
              </ol>
            </nav>
            <Text tag="h1" variant="displayMD" className="mt-12 text-white">
              {page.heading}
            </Text>
            {page.dateline ? (
              <Text tag="p" variant="textBase" className="text-base-400 mt-4">
                <InlineText text={page.dateline} />
              </Text>
            ) : null}
          </div>
        </Wrapper>
      </section>
      <section>
        <Wrapper variant="standard" className="py-12">
          <div className="mx-auto max-w-xl">
            {page.blocks.map((block) => (
              <Block key={blockKey(block, anchors)} anchor={anchors.get(block)} block={block} />
            ))}
          </div>
        </Wrapper>
      </section>
    </>
  );
};
