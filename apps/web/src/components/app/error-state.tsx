import type { ReactNode } from "react";
import Link from "next/link";
import { Button } from "@repo/ui/components/button";

import { workspacePath } from "@repo/contract/workspace/workspace-paths";

import { PageHeader } from "./page-header";

interface ErrorStateProps {
  /** Offered before the way out (e.g. "Try again"). */
  actions?: ReactNode;
  /** Where the way out leads: the workspace's home (`backHome`), or the list a page is in. */
  back: { href: string; label: string };
  message: ReactNode;
  title: string;
  /** Settings pages sit under the settings layout's own header. */
  withHeader: boolean;
}

/** The way out to the home of the workspace with this slug. */
export const backHome = (workspace: string) => ({
  href: workspacePath(workspace),
  label: "Back to home",
});

/**
 * A page that can't show what it was asked for: what happened, why, and a way out. Server-safe,
 * so a page renders it itself when its primary read finds nothing, and `RouteError` renders it
 * for errors a page throws.
 */
export const ErrorState = ({ actions, back, message, title, withHeader }: ErrorStateProps) => (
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

/** An unknown or malformed id or slug in `workspace` (its slug): nothing to retry. */
export const NotFoundState = ({
  message,
  withHeader,
  workspace,
}: {
  message: string;
  withHeader: boolean;
  workspace: string;
}) => (
  <ErrorState
    title="Not found"
    message={message}
    withHeader={withHeader}
    back={backHome(workspace)}
  />
);
