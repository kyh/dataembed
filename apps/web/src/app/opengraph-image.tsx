import { ImageResponse } from "next/og";

import { siteConfig } from "@/lib/site-config";

export const alt = `${siteConfig.name} — Search the web like a database`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const Image = () => {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 80,
        backgroundColor: "#0a0a0a",
        backgroundImage:
          "repeating-linear-gradient(-45deg, #171717 0, #171717 1px, transparent 1px, transparent 12px)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
        <div
          style={{
            width: 20,
            height: 20,
            backgroundColor: "#6d28d9",
          }}
        />
        <div style={{ fontSize: 36, color: "#fafafa", fontWeight: 600 }}>{siteConfig.name}</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div
          style={{
            fontSize: 84,
            color: "#fafafa",
            fontWeight: 700,
            letterSpacing: "-0.03em",
            lineHeight: 1.05,
          }}
        >
          Search the web like a database.
        </div>
        <div style={{ fontSize: 32, color: "#a3a3a3" }}>
          The open source alternative to Exa Websets.
        </div>
      </div>
    </div>,
    size,
  );
};

export default Image;
