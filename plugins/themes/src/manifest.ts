import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "views",
  contributes: {
    themes: [
      {
        description:
          "Warm and flat: an off-white page, grey panels, near-black ink and Geist, dense tables, the rail and its sidebars.",
        id: "fieldnote",
        theme: {},
        title: "Fieldnote",
      },
      {
        description:
          "A personal CRM's calm: a white page, an orange-red accent, serif headings, roomier controls and tabs across the top.",
        id: "youspot",
        theme: {
          colors: {
            dark: {
              primary: "#ff6a2b",
              "primary-foreground": "#ffffff",
              ring: "#ff6a2b66",
            },
            light: {
              accent: "#f5f5f4",
              background: "#fcfcfb",
              border: "#e7e3e0",
              card: "#ffffff",
              foreground: "#0f0a08",
              input: "#d8d3d0",
              muted: "#f5f5f4",
              "muted-foreground": "#6b675e",
              popover: "#ffffff",
              primary: "#ff4800",
              "primary-foreground": "#ffffff",
              ring: "#ff480066",
              "shell-frame": "#ffffff",
              sidebar: "#fcfcfb",
            },
          },
          fonts: { heading: "georgia", sans: "geist" },
          frame: "tabs",
          radius: 0.5625,
          spacing: 0.27,
          uiText: 0.875,
        },
        title: "YouSpot",
      },
    ],
  },
  description: "The app's built-in themes. Any plugin, a workspace's own too, can add more.",
  icon: "palette",
  id: "themes",
  name: "Themes",
  tier: "core",
});
