import type { Metadata, Viewport } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import { GlobalAlertDialog } from "@repo/ui/components/alert-dialog";
import { TooltipProvider } from "@repo/ui/components/tooltip";

import { THEME_SCRIPT } from "@/components/app/theme-script";
import { ThemedToaster } from "@/components/app/themed-toaster";
import { siteConfig } from "@/lib/site-config";
import { ORPCReactProvider } from "@/orpc/react";

import "./styles/globals.css";

const inter = Inter({
  axes: ["opsz"],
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

// The theme script flips `dark` on <html> before paint, so the server's class can differ from
// the client's on that one element; hydration warnings are suppressed there and nowhere else.
const RootLayout = (props: LayoutProps<"/">) => (
  <html
    lang="en"
    className={`dark ${inter.variable} ${geistMono.variable}`}
    suppressHydrationWarning
  >
    <head>
      {/* oxlint-disable-next-line react/no-danger -- a constant snippet of ours, with no input in it; a plain inline script runs while the HTML parses, before first paint (next/script's beforeInteractive waits for Next's runtime) */}
      <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
    </head>
    <body className="bg-background text-foreground font-sans antialiased">
      <TooltipProvider>
        <ORPCReactProvider>{props.children}</ORPCReactProvider>
        <ThemedToaster />
        <GlobalAlertDialog />
      </TooltipProvider>
    </body>
  </html>
);

export default RootLayout;
