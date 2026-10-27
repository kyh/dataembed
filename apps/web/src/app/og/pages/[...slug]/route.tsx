import { notFound } from "next/navigation";
import { ImageResponse } from "next/og";

import type { ProsePage } from "@/lib/agent/site-pages";
import { prosePages } from "@/lib/agent/site-pages";
import { OgCard } from "@/lib/og-card";
import { OG_IMAGE_SIZE, prosePageCard } from "@/lib/page-metadata";

const PREFIX = "/og/pages/";

/** The route's own segments of a page's card URL: `[about, image.png]` for `/about`. */
const segmentsOf = (page: ProsePage) => prosePageCard(page).url.slice(PREFIX.length).split("/");

/** A prose page's 1200×630 social card: its heading and description. */
export const GET = async (
  _request: Request,
  { params }: { params: Promise<{ slug: string[] }> },
) => {
  const { slug } = await params;
  const url = `${PREFIX}${slug.join("/")}`;
  const page = prosePages.find((candidate) => prosePageCard(candidate).url === url);
  if (!page) {
    notFound();
  }
  return new ImageResponse(
    <OgCard subtitle={page.description} title={page.heading} />,
    OG_IMAGE_SIZE,
  );
};

export const generateStaticParams = () => prosePages.map((page) => ({ slug: segmentsOf(page) }));
