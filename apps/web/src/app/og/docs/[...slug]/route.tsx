import { notFound } from "next/navigation";
import { ImageResponse } from "next/og";

import { OgCard } from "#/lib/og-card.tsx";
import { OG_IMAGE_SIZE } from "#/lib/page-metadata.ts";
import { source } from "#/lib/source.ts";

/** A docs page's 1200×630 social card (`docPageCard`): its title and description. */
export const GET = async (_request: Request, { params }: RouteContext<"/og/docs/[...slug]">) => {
  const { slug } = await params;
  const page = slug.at(-1) === "image.png" ? source.getPage(slug.slice(0, -1)) : undefined;

  if (!page) {
    notFound();
  }

  return new ImageResponse(
    <OgCard kicker="Docs" subtitle={page.data.description} title={page.data.title} />,
    OG_IMAGE_SIZE,
  );
};

export const generateStaticParams = () =>
  source.getPages().map((page) => ({ slug: [...page.slugs, "image.png"] }));
