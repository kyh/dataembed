import { notFound } from "next/navigation";
import { createRelativeLink } from "fumadocs-ui/mdx";
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/page";

import { JsonLd } from "@/app/(marketing)/_components/json-ld";
import { buildDocPageGraph } from "@/lib/agent/structured-data";
import { OG_IMAGE_SIZE, pageMetadata } from "@/lib/page-metadata";
import { siteConfig } from "@/lib/site-config";
import { getPageImage, source } from "@/lib/source";
import { getMDXComponents } from "@/mdx-components";

// Docs are MDX, fully static. Under Cache Components an unknown slug would
// otherwise stream the fallback shell before notFound() fires and answer 200;
// requiring static output makes it wait for the render, so it 404s.
export const ensureStatic = "navigation";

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
    description,
    images: [
      { alt: `${title} — ${siteConfig.name} docs`, url: getPageImage(page).url, ...OG_IMAGE_SIZE },
    ],
    modifiedTime: page.data.lastModified?.toISOString(),
    path: page.url,
    title,
    type: "article",
  });
};

export default Page;
