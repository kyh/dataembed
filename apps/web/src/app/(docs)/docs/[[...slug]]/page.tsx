import { notFound } from "next/navigation";
import { createRelativeLink } from "fumadocs-ui/mdx";
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/page";

import { JsonLd } from "@/lib/agent/json-ld";
import { buildDocPageGraph } from "@/lib/agent/structured-data";
import { docPageCard, pageMetadata } from "@/lib/page-metadata";
import { siteConfig } from "@/lib/site-config";
import { source } from "@/lib/source";
import { getMDXComponents } from "@/mdx-components";

export const ensureStatic = "navigation";
export const instant = false;

const Page = async (props: PageProps<"/docs/[[...slug]]">) => {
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
          image: docPageCard(page).url,
          lastModified: page.data.modified,
          title: page.data.title,
          url: page.url,
        })}
      />
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <MDXContent components={getMDXComponents({ a: createRelativeLink(source, page) })} />
      </DocsBody>
    </DocsPage>
  );
};

export const generateStaticParams = () => source.generateParams();

export const generateMetadata = async (props: PageProps<"/docs/[[...slug]]">) => {
  const params = await props.params;
  const page = source.getPage(params.slug);

  if (!page) {
    notFound();
  }

  return pageMetadata({
    card: docPageCard(page),
    description: page.data.description ?? siteConfig.description,
    modifiedTime: page.data.modified.toISOString(),
    path: page.url,
    title: page.data.title,
    type: "article",
  });
};

export default Page;
