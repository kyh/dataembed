import type { ColorToken, Theme } from "./theme-schema.ts";
import { FONT_ROLES, FONTS } from "./theme-schema.ts";

const ROOT_SELECTOR = ":root:root";
const LIGHT_SELECTOR = ":root:not(.dark),:root:has(.light)";
const DARK_SELECTOR = ":root.dark:not(:has(.light))";

const FONT_VARIABLES = {
  heading: "--heading-font",
  mono: "--font-mono",
  sans: "--font-sans",
} as const;

const SIZE_VARIABLES = { radius: "--radius", spacing: "--spacing", uiText: "--ui-text" } as const;

const SIZE_KEYS = ["radius", "spacing", "uiText"] as const;

type Declaration = readonly [string, string];

const paletteDeclarations = (palette: Partial<Record<ColorToken, string>> | undefined) =>
  Object.entries(palette ?? {}).map<Declaration>(([token, value]) => [`--${token}`, value]);

const fontDeclarations = (fonts: Theme["fonts"]) =>
  FONT_ROLES.flatMap<Declaration>((role) => {
    const font = fonts?.[role];

    return font === undefined ? [] : [[FONT_VARIABLES[role], FONTS[font].family]];
  });

const sizeDeclarations = (theme: Theme) =>
  SIZE_KEYS.flatMap<Declaration>((key) => {
    const value = theme[key];

    return value === undefined ? [] : [[SIZE_VARIABLES[key], `${value}rem`]];
  });

const rule = (selector: string, declarations: readonly Declaration[]) =>
  declarations.length === 0
    ? ""
    : `${selector}{${declarations.map(([name, value]) => `${name}:${value};`).join("")}}`;

/**
 * The stylesheet that lays a theme over the base tokens. It sets them on the root, so a token
 * derived from another (`--card-foreground: var(--foreground)`) follows, and outranks the base's
 * rules by specificity, wherever it loads. Every value comes from a closed type.
 */
export const themeStyleOf = (theme: Theme) =>
  [
    rule(ROOT_SELECTOR, [...fontDeclarations(theme.fonts), ...sizeDeclarations(theme)]),
    rule(LIGHT_SELECTOR, paletteDeclarations(theme.colors?.light)),
    rule(DARK_SELECTOR, paletteDeclarations(theme.colors?.dark)),
  ].join("");

/**
 * The same over an element marked `data-theme-preview="<id>"`, which the base tokens also cover:
 * a preview of the theme beside the one the app wears. The id is a theme's, of a closed alphabet.
 */
export const themePreviewStyleOf = (theme: Theme, id: string) => {
  const scope = `[data-theme-preview="${id.replaceAll(/[^a-z0-9/_-]/gu, "")}"]`;

  return [
    rule(scope, [
      ...fontDeclarations(theme.fonts),
      ...sizeDeclarations(theme),
      ...paletteDeclarations(theme.colors?.light),
    ]),
    rule(`.dark ${scope}`, paletteDeclarations(theme.colors?.dark)),
  ].join("");
};
