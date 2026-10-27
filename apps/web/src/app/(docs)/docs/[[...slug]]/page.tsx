import { notFound } from "next/navigation";
import { createRelativeLink } from "fumadocs-ui/mdx";
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/page";

import { JsonLd } from "@/app/(marketing)/_components/json-ld";
import { buildDocPageGraph } from "@/lib/agent/structured-data";
import { pageMetadata } from "@/lib/page-metadata";
import { siteConfig } from "@/lib/site-config";
import { getPageImage, source } from "@/lib/source";
import { getMDXComponents } from "@/mdx-components";

// Docs are MDX, fully static. Under Cache Components an unknown slug would
// otherwise stream the fallback shell before notFound() fires and answer 200;
// requiring static output makes it wait for the render, so it 404s.
export const ensureStatic = "navigation";
// So a navigation loads a prerendered page and needs no App Shell. The slug is
// read up front, not behind Suspense (where an unknown slug would answer 200),
// which the dev App Shell check reports as URL data outside Suspense: opt this
// route out of that check.
export const instant = false;

const Page = async (props: { params: Promise<{ slug?: string[] }> }) => {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) {
    notFound();
  }

  const MDXContent = page.data.body;

  return (
    <DocsPage toc={page.data.toc} full={page.data.full}>
      <JsonLd
        node={buildDocPageGraph({
          description: page.data.description,
          image: getPageImage(page).url,
          lastModified: page.data.lastModified,
          title: page.data.title,
          url: page.url,
        })}
      />
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <MDXContent
          components={getMDXComponents({
            // this allows you to link to other pages with relative file paths
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
    </DocsPage>
  );
};

export const generateStaticParams = () => source.generateParams();

export const generateMetadata = async (props: { params: Promise<{ slug?: string[] }> }) => {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) {
    notFound();
  }

  const { title } = page.data;
  const description = page.data.description ?? siteConfig.description;
  return pageMetadata({
    card: { alt: `${title} — ${siteConfig.name} docs`, url: getPageImage(page).url },
    description,
    modifiedTime: page.data.lastModified?.toISOString(),
    path: page.url,
    title,
    type: "article",
  });
};

export default Page;
