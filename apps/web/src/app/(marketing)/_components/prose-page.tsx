import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";

import type { ProseBlock, ProseListItem, ProsePage } from "@/lib/agent/site-pages";
import { rendersOutsideRouter } from "@/lib/agent/site-pages";
import { buildProsePageGraph } from "@/lib/agent/structured-data";
import { siteConfig } from "@/lib/site-config";
import { JsonLd } from "./json-ld";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

export const prosePageMetadata = (page: ProsePage): Metadata => ({
  alternates: { canonical: page.path },
  description: page.description,
  title: page.title,
});

const ProseLink = ({ item }: { item: ProseListItem & { href: string } }) =>
  rendersOutsideRouter(item.href) ? (
    <a
      href={item.href}
      className="text-white hover:underline"
      {...(item.href.startsWith("http") ? { rel: "noreferrer", target: "_blank" } : {})}
    >
      {item.label}
    </a>
  ) : (
    <Link href={item.href} className="text-white hover:underline">
      {item.label}
    </Link>
  );

const ListItem = ({ item }: { item: ProseListItem }) => (
  <li>
    {item.href ? (
      <ProseLink item={{ ...item, href: item.href }} />
    ) : (
      <span className="text-white">{item.label}</span>
    )}
    {item.text ? ` — ${item.text}` : null}
  </li>
);

const Block = ({ block }: { block: ProseBlock }) => {
  if (block.kind === "heading") {
    return (
      <Text tag="h2" variant="textLG" className="font-display mt-10 text-white">
        {block.text}
      </Text>
    );
  }
  if (block.kind === "list") {
    return (
      <ul className="text-base-400 mt-3 list-disc space-y-2 pl-5 leading-relaxed">
        {block.items.map((item) => (
          <ListItem key={item.label} item={item} />
        ))}
      </ul>
    );
  }
  return (
    <Text tag="p" variant="textBase" className="text-base-400 mt-3 leading-relaxed">
      {block.text}
    </Text>
  );
};

export const GithubIssuesContact = () => (
  <Text tag="p" variant="textSM" className="text-base-500 mt-12">
    Contact:{" "}
    <a
      href={`${siteConfig.github}/issues`}
      target="_blank"
      rel="noreferrer"
      className="text-white hover:underline"
    >
      GitHub issues
    </a>
  </Text>
);

export const ProsePageView = ({ page, children }: { page: ProsePage; children?: ReactNode }) => (
  <section>
    <JsonLd node={buildProsePageGraph(page)} />
    <Wrapper variant="standard" className="relative pt-32 pb-24">
      <div className="mx-auto max-w-2xl">
        <Text tag="h1" variant="displayMD" className="font-display text-white">
          {page.heading}
        </Text>
        {page.updated ? (
          <Text tag="p" variant="textSM" className="text-base-500 mt-2">
            {`Last updated ${page.updated}`}
          </Text>
        ) : null}
        <div className="mt-8">
          {page.blocks.map((block) => (
            <Block key={block.kind === "list" ? block.items[0]?.label : block.text} block={block} />
          ))}
        </div>
        {children}
      </div>
    </Wrapper>
  </section>
);
