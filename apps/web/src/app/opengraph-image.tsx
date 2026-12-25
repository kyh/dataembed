import { ImageResponse } from "next/og";

import { OgCard } from "#/lib/og-card.tsx";
import { OG_IMAGE_SIZE, siteCard } from "#/lib/page-metadata.ts";

export const { alt } = siteCard;
export const size = OG_IMAGE_SIZE;
export const contentType = "image/png";

const Image = () =>
  new ImageResponse(
    <OgCard
      subtitle="Ask for the app you want to work in. Open source."
      title="Malleable software on your own data."
    />,
    size,
  );

export default Image;
