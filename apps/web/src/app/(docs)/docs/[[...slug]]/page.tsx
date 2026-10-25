import { notFound } from "next/navigation";
import { createRelativeLink } from "fumadocs-ui/mdx";
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/page";

import { source } from "@/lib/source";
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

  return {
    alternates: { canonical: page.url },
    description: page.data.description,
    title: page.data.title,
  };
};

export default Page;
