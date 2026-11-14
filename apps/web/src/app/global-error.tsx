"use client";

import { useEffect } from "react";

import { siteButtonVariants } from "@/components/site/site-button";
import { Text, TwoTone } from "@/components/site/text";

import "./styles/globals.css";

interface GlobalErrorProps {
  error: unknown;
  retry: () => void;
}

// Catches errors thrown by the root layout itself, so it replaces the layout entirely and renders
// its own document: <html>, <body>, its title and the stylesheet (Next hands it none of the
// layout's). Otherwise dependency-free, since the providers, fonts and WebGL the site usually
// brings may be exactly what failed: the site's palette (`.site`) on a plain panel.
const GlobalError = ({ error, retry }: GlobalErrorProps) => {
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the browser's console: the error this page caught is logged once, where a render would log it every time
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en" className="site">
      <body className="bg-background text-foreground font-sans antialiased">
        <title>Something went wrong</title>
        <div className="h-svh p-3">
          <div className="bg-muted flex h-full items-center justify-center rounded-xl p-6">
            <div className="bg-background flex w-80 flex-col rounded-xl p-5">
              <span className="text-muted-foreground text-sm">Error</span>
              <Text tag="h1" variant="textXL" className="mt-6 tracking-tight">
                <TwoTone lead="Something went wrong." rest="The app failed to load." />
              </Text>
              <Text variant="textSM" className="text-muted-foreground mt-4 text-pretty">
                Trying again usually fixes it.
              </Text>
              <button
                type="button"
                onClick={() => retry()}
                className={siteButtonVariants({ className: "mt-6", size: "xs" })}
              >
                Try again
              </button>
            </div>
          </div>
        </div>
      </body>
    </html>
  );
};

export default GlobalError;
