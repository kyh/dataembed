"use client";

import { DownloadIcon } from "lucide-react";
import Link from "next/link";

import { authClient } from "#/auth/auth-client.ts";
import { siteButtonVariants } from "#/components/site/site-button.ts";
import { MAC_DOWNLOAD_PATH } from "#/lib/mac-download.ts";

const LABEL = (
  <>
    <DownloadIcon aria-hidden="true" className="size-4" />
    Download for Mac
  </>
);

/**
 * The site's main call to action. Signed in, it downloads the Mac app; signed out, it opens the
 * waitlist, since the app is no use without an account. Until the session is known (always, on
 * the server) it reads the same but goes nowhere, so nobody is sent the wrong way.
 */
export const MacDownloadButton = () => {
  const { data: session, isPending } = authClient.useSession();

  if (isPending) {
    return (
      <span aria-hidden className={siteButtonVariants()}>
        {LABEL}
      </span>
    );
  }

  return session ? (
    <a href={MAC_DOWNLOAD_PATH} className={siteButtonVariants()}>
      {LABEL}
    </a>
  ) : (
    <Link href="/waitlist" className={siteButtonVariants()}>
      {LABEL}
    </Link>
  );
};
