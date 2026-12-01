import { notFound } from "next/navigation";
import { ImageResponse } from "next/og";

import { OgCard } from "#/lib/og-card.tsx";
import { OG_IMAGE_SIZE } from "#/lib/page-metadata.ts";
import { findSitePage, sitePages } from "#/lib/source.ts";

/** A site page's 1200×630 social card (`sitePageCard`): its heading and description. */
export const GET = async (_request: Request, { params }: RouteContext<"/og/pages/[...slug]">) => {
  const { slug } = await params;

  const page =
    slug.at(-1) === "image.png" ? findSitePage(`/${slug.slice(0, -1).join("/")}`) : undefined;

  if (!page) {
    notFound();
  }

  return new ImageResponse(
    <OgCard subtitle={page.data.description} title={page.data.heading} />,
    OG_IMAGE_SIZE,
  );
};

export const generateStaticParams = () =>
  sitePages.getPages().map((page) => ({ slug: [...page.slugs, "image.png"] }));
