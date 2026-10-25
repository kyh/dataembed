import type { ReactNode } from "react";
import Link from "next/link";
import { Button } from "@repo/ui/components/button";

import { PageHeader } from "./page-header";

interface ErrorStateProps {
  /** Offered before the way out (e.g. "Try again"). */
  actions?: ReactNode;
  /** Where the way out leads; home by default. */
  back?: { href: string; label: string };
  message: ReactNode;
  title: string;
  /** Settings pages sit under the settings layout's own header. */
  withHeader: boolean;
}

const HOME = { href: "/home", label: "Back to home" };

/**
 * A page that can't show what it was asked for: what happened, why, and a way out. Server-safe,
 * so a page renders it itself when its primary read finds nothing, and `RouteError` renders it
 * for errors a page throws.
 */
export const ErrorState = ({
  actions,
  back = HOME,
  message,
  title,
  withHeader,
}: ErrorStateProps) => (
  <>
    {withHeader ? <PageHeader title={title} /> : null}
    <div className="flex flex-col items-center gap-3 p-12 text-center text-sm text-muted-foreground">
      {withHeader ? null : <p className="font-medium text-foreground">{title}</p>}
      <p className="max-w-md text-balance">{message}</p>
      <div className="flex items-center gap-2">
        {actions}
        <Button variant="outline" size="sm" render={<Link href={back.href} />} nativeButton={false}>
          {back.label}
        </Button>
      </div>
    </div>
  </>
);

/** An unknown or malformed id or slug: nothing to retry. */
export const NotFoundState = ({
  message,
  withHeader,
}: {
  message: string;
  withHeader: boolean;
}) => <ErrorState title="Not found" message={message} withHeader={withHeader} />;
