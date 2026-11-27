import { z } from "zod";

import { localIdSchema } from "../plugin/type-id";

export const COLOR_TOKENS = [
  "background",
  "foreground",
  "card",
  "popover",
  "primary",
  "primary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "border",
  "input",
  "ring",
  "destructive",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "shell-frame",
  "sidebar",
] as const;

export const colorTokenSchema = z.enum(COLOR_TOKENS);

export type ColorToken = z.infer<typeof colorTokenSchema>;

const NUMBER = String.raw`\d{1,3}(?:\.\d{1,4})?`;
const ALPHA = String.raw`(?: \/ ${NUMBER}%?)?`;

const COLOR_PATTERN = new RegExp(
  String.raw`^(?:#[0-9a-f]{6}|#[0-9a-f]{8}|oklch\(${NUMBER}%? ${NUMBER} ${NUMBER}${ALPHA}\))$`,
  "u",
);

/** Only a hex or an oklch() literal, so a theme's value can never escape its declaration. */
export const colorValueSchema = z
  .string()
  .regex(COLOR_PATTERN, "Expected #rrggbb, #rrggbbaa or oklch(L C H), e.g. oklch(62% 0.21 38)");

const paletteSchema = z
  .partialRecord(colorTokenSchema, colorValueSchema)
  .describe("Colors by token; a token left out keeps the base theme's");

export const FONTS = {
  geist: { family: "var(--font-geist)", title: "Geist" },
  "geist-mono": { family: "var(--font-geist-mono)", title: "Geist Mono" },
  inter: { family: "var(--font-inter)", title: "Inter" },
  "instrument-serif": { family: "var(--font-instrument-serif)", title: "Instrument Serif" },
  georgia: { family: 'Georgia, "Times New Roman", serif', title: "Georgia" },
} as const satisfies Record<string, { family: string; title: string }>;

export type FontId = keyof typeof FONTS;

export const FONT_IDS = [
  "geist",
  "geist-mono",
  "inter",
  "instrument-serif",
  "georgia",
] as const satisfies readonly FontId[];

const fontIdSchema = z.enum(FONT_IDS);

export const FONT_ROLES = ["sans", "heading", "mono"] as const;

export type FontRole = (typeof FONT_ROLES)[number];

export const FRAMES = ["sidebar", "tabs"] as const;

export const frameSchema = z
  .enum(FRAMES)
  .describe(
    "sidebar: the rail and its sidebars on the left; tabs: the same sections as tabs across the top, the page centered",
  );

export type Frame = z.infer<typeof frameSchema>;

/**
 * A theme: what it sets over the base theme (Brightlight's tokens in `@repo/ui/globals.css`),
 * nothing more. An empty theme is the base.
 */
export const themeSchema = z.strictObject({
  colors: z
    .strictObject({ dark: paletteSchema.optional(), light: paletteSchema.optional() })
    .optional(),
  fonts: z.partialRecord(z.enum(FONT_ROLES), fontIdSchema).optional(),
  frame: frameSchema.optional(),
  radius: z.number().min(0).max(1.5).optional().describe("Corner radius in rem; the base is 0.5"),
  spacing: z
    .number()
    .min(0.2)
    .max(0.35)
    .optional()
    .describe(
      "The spacing unit in rem, which every padding, gap and control size scales by; the base is 0.25",
    ),
  uiText: z
    .number()
    .min(0.6875)
    .max(1)
    .optional()
    .describe("The app's UI text size in rem; the base is 0.8125 (13px)"),
});

export type Theme = z.infer<typeof themeSchema>;

export const BASE_FRAME: Frame = "sidebar";

export const frameOf = (theme: Theme) => theme.frame ?? BASE_FRAME;

export const themeContributionSchema = z.strictObject({
  description: z.string().trim().min(1).max(280).optional(),
  id: localIdSchema.describe("Local id; the theme's full id is <pluginId>/<id>"),
  theme: themeSchema,
  title: z.string().trim().min(1).max(60),
});

export type ThemeContribution = z.infer<typeof themeContributionSchema>;

export const themeSummarySchema = z.object({
  description: z.string().nullable(),
  id: z.string().describe("<pluginId>/<id>, what a layout's theme op takes"),
  pluginId: z.string(),
  theme: themeSchema,
  title: z.string(),
});

export type ThemeSummary = z.infer<typeof themeSummarySchema>;
