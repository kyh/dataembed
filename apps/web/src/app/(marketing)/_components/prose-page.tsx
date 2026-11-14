import type { MDXComponents } from "mdx/types";
import type { Metadata } from "next";
import Link from "next/link";
import { cn } from "cn";

import { formatPinnedLongDate } from "@repo/datagrid/lib/data-grid-values";
import { Text } from "@/components/site/text";
import { JsonLd } from "@/lib/agent/json-ld";
import { buildProsePageGraph } from "@/lib/agent/structured-data";
import { pageMetadata, prosePageCard } from "@/lib/page-metadata";
import { SiteLink } from "@/lib/site-link";
import type { ProsePage } from "@/lib/source";
import { proseSource } from "@/lib/source";

import { Grid } from "./grid";
import { Wrapper } from "./wrapper";

const PROSE_LINK = "text-foreground hover:text-muted-foreground duration-200";

export const prosePageMetadata = (page: ProsePage): Metadata =>
  pageMetadata({
    card: prosePageCard(page),
    description: page.data.description,
    path: page.url,
    title: page.data.title,
  });

/** The site's type for a page body, in place of the docs' fumadocs styles. */
const proseComponents: MDXComponents = {
  a: ({ href = "", children }) => (
    <SiteLink href={href} className={PROSE_LINK}>
      {children}
    </SiteLink>
  ),
  h2: ({ id, children }) => (
    <Text
      tag="h2"
      id={id}
      className="text-foreground mt-14 scroll-mt-32 text-2xl font-medium tracking-tight first:mt-0"
    >
      {children}
    </Text>
  ),
  h3: ({ id, children }) => (
    <Text tag="h3" id={id} className="text-foreground mt-8 scroll-mt-32 font-medium tracking-tight">
      {children}
    </Text>
  ),
  hr: () => <hr className="border-border mt-14" />,
  p: ({ children }) => <Text className="mt-4 leading-7">{children}</Text>,
  strong: ({ children }) => <strong className="text-foreground font-medium">{children}</strong>,
  table: ({ children }) => (
    <div className="mt-6 overflow-x-auto">
      <table className="w-full min-w-xl border-collapse text-left text-sm leading-relaxed">
        {children}
      </table>
    </div>
  ),
  td: ({ children }) => <td className="px-3 py-2 align-top">{children}</td>,
  th: ({ children }) => (
    <th scope="col" className="text-foreground px-3 py-2 align-bottom font-medium">
      {children}
    </th>
  ),
  tr: ({ children }) => <tr className="border-border border-b">{children}</tr>,
  ul: ({ children }) => (
    <ul className="marker:text-muted-foreground mt-4 list-disc space-y-2 pl-5 leading-7">
      {children}
    </ul>
  ),
};

const LegalSwitcher = ({ current }: { current: string }) => (
  <nav
    aria-label="Legal documents"
    className="bg-muted flex w-fit max-w-full overflow-x-auto rounded-lg p-1"
  >
    {proseSource
      .getPages()
      .filter((page) => page.data.legal)
      .map((page) => {
        const isCurrent = page.url === current;
        return (
          <Link
            key={page.url}
            href={page.url}
            aria-current={isCurrent ? "page" : undefined}
            className={cn(
              "flex h-8 shrink-0 items-center rounded-md px-3 text-sm whitespace-nowrap duration-200",
              isCurrent ? "bg-card text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {page.data.heading}
          </Link>
        );
      })}
  </nav>
);

export const ProsePageView = ({ page }: { page: ProsePage }) => {
  const { body: Body, description, heading, legal, toc } = page.data;
  const sections = toc.filter((item) => item.depth === 2);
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
            {heading}
          </Text>
          <Text className="text-muted-foreground mt-6 max-w-md text-pretty">{description}</Text>
          {legal ? (
            <div className="mt-12 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <LegalSwitcher current={page.url} />
              <Text variant="textSM" className="text-muted-foreground">
                <strong className="text-foreground font-medium">{legal.revisedLabel}</strong>{" "}
                <time dateTime={legal.revised.toISOString().slice(0, 10)}>
                  {formatPinnedLongDate(legal.revised)}
                </time>
              </Text>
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
                      <li key={section.url}>
                        <a href={section.url} className={PROSE_LINK}>
                          {section.title}
                        </a>
                      </li>
                    ))}
                  </ol>
                </nav>
              ) : null}
            </aside>
            <div className="text-muted-foreground col-span-12 lg:col-span-7 lg:col-start-5">
              <Body components={proseComponents} />
            </div>
          </Grid>
        </Wrapper>
      </section>
    </>
  );
};
