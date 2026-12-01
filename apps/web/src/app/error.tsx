"use client";

import Link from "next/link";
import { useEffect } from "react";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { siteButtonVariants } from "#/components/site/site-button.ts";
import { SiteTheme } from "#/components/site/site-theme.tsx";
import { Text, TwoTone } from "#/components/site/text.tsx";

interface ErrorPageProps {
  error: unknown;
  retry: () => void;
}

const ErrorPage = ({ error, retry }: ErrorPageProps) => {
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the browser's console: the error this page caught is logged once, where a render would log it every time
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <SiteTheme className="h-svh p-3">
      <ShaderPanel seed={16} className="h-full">
        <div className="bg-background relative flex w-80 flex-col rounded-xl p-5">
          <span className="text-muted-foreground text-sm">Error</span>
          <Text tag="h1" variant="textXL" className="mt-6 tracking-tight">
            <TwoTone lead="Something went wrong." rest="On our side, not yours." />
          </Text>
          <Text variant="textSM" className="text-muted-foreground mt-4 text-pretty">
            An unexpected error occurred. Trying again usually fixes it.
          </Text>
          <div className="mt-6 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                retry();
              }}
              className={siteButtonVariants({ size: "xs" })}
            >
              Try again
            </button>
            <Link href="/" className={siteButtonVariants({ size: "xs", variant: "muted" })}>
              Go home
            </Link>
          </div>
        </div>
      </ShaderPanel>
    </SiteTheme>
  );
};

export default ErrorPage;
