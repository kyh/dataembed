import { ImageResponse } from "next/og";

import { OgCard } from "@/lib/og-card";
import { OG_IMAGE_SIZE, siteCard } from "@/lib/page-metadata";

export const { alt } = siteCard;
export const size = OG_IMAGE_SIZE;
export const contentType = "image/png";

const Image = () =>
  new ImageResponse(
    <OgCard title="Search the web like a database." subtitle="An alternative to Exa Websets." />,
    size,
  );

export default Image;
