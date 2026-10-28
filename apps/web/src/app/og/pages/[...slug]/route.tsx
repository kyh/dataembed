import { notFound } from "next/navigation";
import { ImageResponse } from "next/og";

import { findProsePage, prosePages } from "@/lib/agent/site-pages";
import { OgCard } from "@/lib/og-card";
import { OG_IMAGE_SIZE } from "@/lib/page-metadata";

/** A prose page's 1200×630 social card (`prosePageCard`): its heading and description. */
export const GET = async (
  _request: Request,
  { params }: { params: Promise<{ slug: string[] }> },
) => {
  const { slug } = await params;
  const page =
    slug.at(-1) === "image.png" ? findProsePage(`/${slug.slice(0, -1).join("/")}`) : undefined;
  if (!page) {
    notFound();
  }
  return new ImageResponse(
    <OgCard subtitle={page.description} title={page.heading} />,
    OG_IMAGE_SIZE,
  );
};

export const generateStaticParams = () =>
  prosePages.map((page) => ({ slug: [...page.path.slice(1).split("/"), "image.png"] }));
