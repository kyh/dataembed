import type { Metadata, Viewport } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import { GlobalAlertDialog } from "@repo/ui/components/alert-dialog";
import { Toaster } from "@repo/ui/components/sonner";
import { TooltipProvider } from "@repo/ui/components/tooltip";

import { DesktopMenuListener } from "@/components/app/desktop-menu-listener";
import { DesktopUpdates } from "@/components/app/desktop-updates";
import { ThemeProvider } from "@/components/app/theme-provider";
import { siteConfig } from "@/lib/site-config";
import { ORPCReactProvider } from "@/orpc/react";

import "./styles/globals.css";

const inter = Inter({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-sans",
});

const geistMono = Geist_Mono({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  // The home-screen title alone; `capable` would default to true and add `mobile-web-app-capable`.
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
  // Next fills the card's title, description and image from `openGraph`.
  twitter: { card: "summary_large_image", creator: siteConfig.twitter },
};

export const viewport: Viewport = {
  themeColor: [
    { color: "white", media: "(prefers-color-scheme: light)" },
    { color: "black", media: "(prefers-color-scheme: dark)" },
  ],
};

// next-themes sets the theme's class and color-scheme on <html> before paint, so the server's
// attributes can differ from the client's on that one element; hydration warnings are suppressed
// there and nowhere else.
const RootLayout = (props: LayoutProps<"/">) => (
  <html lang="en" className={`${inter.variable} ${geistMono.variable}`} suppressHydrationWarning>
    <body className="bg-background text-foreground font-sans antialiased">
      <ThemeProvider>
        <TooltipProvider>
          <ORPCReactProvider>{props.children}</ORPCReactProvider>
          <Toaster />
          <GlobalAlertDialog />
          <DesktopMenuListener />
          <DesktopUpdates />
        </TooltipProvider>
      </ThemeProvider>
    </body>
  </html>
);

export default RootLayout;
