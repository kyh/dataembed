import { hasContent } from "@repo/ui/lib/has-content";
import type { ReactNode } from "react";

import { siteConfig } from "#/lib/site-config.ts";

interface OgCardProps {
  /** The large line. */
  title: ReactNode;
  /** The muted line under it. */
  subtitle?: ReactNode;
  /** Small label beside the wordmark, e.g. the docs section. */
  kicker?: string;
}

/** The card `ImageResponse` renders for the site and for each docs page. */
export const OgCard = ({ title, subtitle, kicker }: OgCardProps) => (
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
      {kicker !== undefined && kicker !== "" ? (
        <div style={{ color: "#737373", fontSize: 36 }}>{`/ ${kicker}`}</div>
      ) : null}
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
        {title}
      </div>
      {hasContent(subtitle) ? (
        <div style={{ color: "#a3a3a3", fontSize: 32 }}>{subtitle}</div>
      ) : null}
    </div>
  </div>
);
