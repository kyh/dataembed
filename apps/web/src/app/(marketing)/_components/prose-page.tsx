import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { Fragment } from "react";

import type { ProseBlock, ProseListItem, ProsePage } from "@/lib/agent/site-pages";
import {
  blockKey,
  headingAnchors,
  listItemKey,
  parseInline,
  rendersOutsideRouter,
} from "@/lib/agent/site-pages";
import { buildProsePageGraph } from "@/lib/agent/structured-data";
import { pageMetadata, prosePageCard } from "@/lib/page-metadata";
import { JsonLd } from "./json-ld";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

export const prosePageMetadata = (page: ProsePage): Metadata =>
  pageMetadata({
    card: prosePageCard(page),
    description: page.description,
    path: page.path,
    title: page.title,
  });

const ProseLink = ({
  href,
  className,
  children,
}: {
  href: string;
  className: string;
  children: ReactNode;
}) =>
  rendersOutsideRouter(href) ? (
    <a
      href={href}
      className={className}
      {...(href.startsWith("http") ? { rel: "noreferrer", target: "_blank" } : {})}
    >
      {children}
    </a>
  ) : (
    <Link href={href} className={className}>
      {children}
    </Link>
  );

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
        <ProseLink
          key={span.start}
          href={span.href}
          className="decoration-base-600 text-white underline underline-offset-2 hover:decoration-white"
        >
          {span.text}
        </ProseLink>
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
        <ProseLink href={item.href} className="text-white hover:underline">
          {item.label}
        </ProseLink>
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
        className="font-display mt-8 scroll-mt-32 text-white"
      >
        {block.text}
      </Text>
    ) : (
      <Text
        tag="h2"
        variant="textLG"
        id={anchor}
        className="font-display mt-10 scroll-mt-32 text-white"
      >
        {block.text}
      </Text>
    );
  }
  if (block.kind === "list") {
    return (
      <ul className="text-base-400 mt-3 list-disc space-y-2 pl-5 leading-relaxed">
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
                  className="border-base-700 border-b px-3 py-2 align-bottom font-medium text-white"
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
    <section>
      <JsonLd node={buildProsePageGraph(page)} />
      <Wrapper variant="standard" className="relative pt-32 pb-24">
        <div className="mx-auto max-w-2xl">
          <Text tag="h1" variant="displayMD" className="font-display text-white">
            {page.heading}
          </Text>
          {page.dateline ? (
            <Text tag="p" variant="textSM" className="text-base-500 mt-2">
              <InlineText text={page.dateline} />
            </Text>
          ) : null}
          <div className="mt-8">
            {page.blocks.map((block) => (
              <Block key={blockKey(block, anchors)} anchor={anchors.get(block)} block={block} />
            ))}
          </div>
        </div>
      </Wrapper>
    </section>
  );
};
