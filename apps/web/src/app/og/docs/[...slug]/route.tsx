import { notFound } from "next/navigation";
import { ImageResponse } from "next/og";

import { OgCard } from "@/lib/og-card";
import { OG_IMAGE_SIZE } from "@/lib/page-metadata";
import { getPageImage, source } from "@/lib/source";

/** A docs page's 1200×630 social card: its title and description. */
export const GET = async (
  _request: Request,
  { params }: { params: Promise<{ slug: string[] }> },
) => {
  const { slug } = await params;
  const page = source.getPage(slug.slice(0, -1));
  if (!page) {
    notFound();
  }
  return new ImageResponse(
    <OgCard kicker="Docs" subtitle={page.data.description} title={page.data.title} />,
    OG_IMAGE_SIZE,
  );
};

export const generateStaticParams = () =>
  source.getPages().map((page) => ({ slug: getPageImage(page).segments }));
