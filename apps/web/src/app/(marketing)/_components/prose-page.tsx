import type { MDXComponents } from "mdx/types";
import type { Metadata } from "next";
import Link from "next/link";
import { cn } from "cn";

import { Text } from "@/components/site/text";
import { JsonLd } from "@/lib/agent/json-ld";
import type { ProsePagePath } from "@/lib/agent/prose-paths";
import { buildProsePageGraph } from "@/lib/agent/structured-data";
import { pageMetadata, prosePageCard } from "@/lib/page-metadata";
import { SiteLink } from "@/lib/site-link";
import { getProsePage } from "@/lib/source";

import { Grid } from "./grid";
import { Wrapper } from "./wrapper";

/** The pages that switch between each other at the top: the legal ones. */
const LEGAL_PAGES = [getProsePage("/privacy"), getProsePage("/terms")];

const PROSE_LINK = "text-foreground hover:text-muted-foreground duration-200";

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
    <th
      scope="col"
      className="border-border text-foreground border-b px-3 py-2 align-bottom font-medium"
    >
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

export const prosePageMetadata = (path: ProsePagePath): Metadata => {
  const page = getProsePage(path);
  return pageMetadata({
    card: prosePageCard(page),
    description: page.data.description,
    path: page.url,
    title: page.data.title,
  });
};

const LegalSwitcher = ({ path }: { path: string }) => (
  <nav
    aria-label="Legal documents"
    className="bg-muted flex w-fit max-w-full overflow-x-auto rounded-lg p-1"
  >
    {LEGAL_PAGES.map((legal) => {
      const current = legal.url === path;
      return (
        <Link
          key={legal.url}
          href={legal.url}
          aria-current={current ? "page" : undefined}
          className={cn(
            "flex h-8 shrink-0 items-center rounded-md px-3 text-sm whitespace-nowrap duration-200",
            current ? "bg-card text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {legal.data.heading}
        </Link>
      );
    })}
  </nav>
);

export const ProsePageView = ({ path }: { path: ProsePagePath }) => {
  const page = getProsePage(path);
  const { body: Body, dateline } = page.data;
  const sections = page.data.toc.filter((item) => item.depth === 2);
  const legal = LEGAL_PAGES.some((legalPage) => legalPage.url === page.url);
  return (
    <>
      <JsonLd
        node={buildProsePageGraph({
          description: page.data.description,
          schemaType: page.data.schemaType,
          title: page.data.title,
          url: page.url,
        })}
      />
      <section>
        <Wrapper className="pt-40 pb-12">
          <Text
            tag="h1"
            variant="displayMD"
            className="text-foreground max-w-2xl font-medium tracking-tight text-balance"
          >
            {page.data.heading}
          </Text>
          <Text className="text-muted-foreground mt-6 max-w-md text-pretty">
            {page.data.description}
          </Text>
          {legal || dateline ? (
            <div className="mt-12 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              {legal ? <LegalSwitcher path={page.url} /> : null}
              {dateline ? (
                <Text variant="textSM" className="text-muted-foreground">
                  {dateline.label ? (
                    <>
                      <strong className="text-foreground font-medium">{dateline.label}</strong>{" "}
                    </>
                  ) : null}
                  {dateline.text}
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
