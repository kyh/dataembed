import { ImageResponse } from "next/og";

import { siteConfig } from "@/lib/site-config";

export const alt = `${siteConfig.name} — Search the web like a database`;
export const size = { height: 630, width: 1200 };
export const contentType = "image/png";

const Image = () =>
  new ImageResponse(
    <div
      style={{
        backgroundColor: "#0a0a0a",
        backgroundImage:
          "repeating-linear-gradient(-45deg, #171717 0, #171717 1px, transparent 1px, transparent 12px)",
        display: "flex",
        flexDirection: "column",
        height: "100%",
        justifyContent: "space-between",
        padding: 80,
        width: "100%",
      }}
    >
      <div style={{ alignItems: "center", display: "flex", gap: 16 }}>
        <div
          style={{
            backgroundColor: "#6d28d9",
            height: 20,
            width: 20,
          }}
        />
        <div style={{ color: "#fafafa", fontSize: 36, fontWeight: 600 }}>{siteConfig.name}</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div
          style={{
            color: "#fafafa",
            fontSize: 84,
            fontWeight: 700,
            letterSpacing: "-0.03em",
            lineHeight: 1.05,
          }}
        >
          Search the web like a database.
        </div>
        <div style={{ color: "#a3a3a3", fontSize: 32 }}>
          The open source alternative to Exa Websets.
        </div>
      </div>
    </div>,
    size,
  );

export default Image;
