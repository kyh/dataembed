import { ImageResponse } from "next/og";

import { OgCard } from "#/lib/og-card.tsx";
import { OG_IMAGE_SIZE, siteCard } from "#/lib/page-metadata.ts";

export const { alt } = siteCard;
export const size = OG_IMAGE_SIZE;
export const contentType = "image/png";

const Image = () =>
  new ImageResponse(
    <OgCard
      subtitle="Your Postgres. Your fields. Your agent. Your plugins."
      title="The CRM you can rebuild."
    />,
    size,
  );

export default Image;
