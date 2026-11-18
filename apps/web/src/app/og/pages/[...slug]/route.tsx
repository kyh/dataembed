import { notFound } from "next/navigation";
import { ImageResponse } from "next/og";

import { OgCard } from "@/lib/og-card";
import { OG_IMAGE_SIZE } from "@/lib/page-metadata";
import { findProsePage, prosePages } from "@/lib/source";

/** A prose page's 1200×630 social card (`prosePageCard`): its heading and description. */
export const GET = async (_request: Request, { params }: RouteContext<"/og/pages/[...slug]">) => {
  const { slug } = await params;

  const page =
    slug.at(-1) === "image.png" ? findProsePage(`/${slug.slice(0, -1).join("/")}`) : undefined;

  if (!page) {
    notFound();
  }

  return new ImageResponse(
    <OgCard subtitle={page.data.description} title={page.data.heading} />,
    OG_IMAGE_SIZE,
  );
};

export const generateStaticParams = () =>
  prosePages.getPages().map((page) => ({ slug: [...page.slugs, "image.png"] }));
