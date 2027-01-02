import { GlobalAlertDialog } from "@repo/ui/components/alert-dialog";
import { Toaster } from "@repo/ui/components/sonner";
import { TooltipProvider } from "@repo/ui/components/tooltip";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Instrument_Serif, Inter } from "next/font/google";

import { DesktopMenuListener } from "#/components/app/desktop-menu-listener.tsx";
import { DesktopUpdates } from "#/components/app/desktop-updates.tsx";
import { ThemeProvider } from "#/components/app/theme-provider.tsx";
import { siteConfig } from "#/lib/site-config.ts";
import { ORPCReactProvider } from "#/orpc/react.tsx";

import "./styles/globals.css";

const geist = Geist({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-geist",
});

const geistMono = Geist_Mono({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

const inter = Inter({
  display: "swap",
  preload: false,
  subsets: ["latin"],
  variable: "--font-inter",
});

const instrumentSerif = Instrument_Serif({
  display: "swap",
  preload: false,
  subsets: ["latin"],
  variable: "--font-instrument-serif",
  weight: "400",
});

const FONT_VARIABLES = [geist, geistMono, inter, instrumentSerif]
  .map((font) => font.variable)
  .join(" ");

export const metadata: Metadata = {
  appleWebApp: { capable: false, title: siteConfig.name },
  description: siteConfig.description,
  metadataBase: new URL(siteConfig.url),
  openGraph: {
    description: siteConfig.description,
    locale: "en_US",
    siteName: siteConfig.name,
    title: siteConfig.name,
    type: "website",
    url: siteConfig.url,
  },
  title: {
    default: siteConfig.name,
    template: `%s | ${siteConfig.name}`,
  },
  twitter: { card: "summary_large_image", creator: siteConfig.twitter },
};

export const viewport: Viewport = {
  interactiveWidget: "resizes-content",
  themeColor: [
    { color: "#f8f7f4", media: "(prefers-color-scheme: light)" },
    { color: "#100e0b", media: "(prefers-color-scheme: dark)" },
  ],
};

const RootLayout = (props: LayoutProps<"/">) => (
  <html lang="en" className={FONT_VARIABLES} suppressHydrationWarning>
    <body className="bg-background text-foreground font-sans antialiased">
      <ThemeProvider>
        <TooltipProvider>
          <ORPCReactProvider>{props.children}</ORPCReactProvider>
          <Toaster mobileOffset={{ bottom: "5rem" }} />
          <GlobalAlertDialog />
          <DesktopMenuListener />
          <DesktopUpdates />
        </TooltipProvider>
      </ThemeProvider>
    </body>
  </html>
);

export default RootLayout;
