import type { Metadata, Viewport } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import Script from "next/script";
import { GlobalAlertDialog } from "@repo/ui/components/alert-dialog";
import { TooltipProvider } from "@repo/ui/components/tooltip";

import { THEME_SCRIPT } from "@/components/app/theme-script";
import { ThemedToaster } from "@/components/app/themed-toaster";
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
  icons: [
    {
      rel: "icon",
      sizes: "96x96",
      type: "image/png",
      url: "/favicon/favicon-96x96.png",
    },
    {
      rel: "icon",
      type: "image/svg+xml",
      url: "/favicon/favicon.svg",
    },
    {
      rel: "shortcut icon",
      url: "/favicon/favicon.ico",
    },
    {
      rel: "apple-touch-icon",
      sizes: "180x180",
      url: "/favicon/apple-touch-icon.png",
    },
  ],
  manifest: "/favicon/site.webmanifest",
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

interface LayoutProps {
  children: React.ReactNode;
}

// The theme script flips `dark` on <html> before paint, so the server's class can differ from
// the client's on that one element; hydration warnings are suppressed there and nowhere else.
const RootLayout = (props: LayoutProps) => (
  <html
    lang="en"
    className={`dark ${inter.variable} ${geistMono.variable}`}
    suppressHydrationWarning
  >
    <body className="bg-background text-foreground font-sans antialiased">
      <Script id="theme" strategy="beforeInteractive">
        {THEME_SCRIPT}
      </Script>
      <TooltipProvider>
        <ORPCReactProvider>{props.children}</ORPCReactProvider>
        <ThemedToaster />
        <GlobalAlertDialog />
      </TooltipProvider>
    </body>
  </html>
);

export default RootLayout;
