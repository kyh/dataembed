import type { ReactNode } from "react";
import Link from "next/link";
import { buttonVariants } from "@repo/ui/components/button";

import type { Failure } from "@repo/contract/failure";
import { workspacePath } from "@repo/contract/workspace/workspace-paths";

import { PageHeader } from "./page-header";

interface ErrorStateProps {
  /** Offered before the way out (e.g. "Try again"). */
  actions?: ReactNode;
  /**
   * Where the way out leads: the workspace's home (`backHome`), the list a page is in, or none on
   * home itself.
   */
  back: { href: string; label: string } | null;
  message: ReactNode;
  title: string;
  /** Settings pages sit under the settings layout's own header. */
  withHeader: boolean;
}

export const backHome = (workspace: string) => ({
  href: workspacePath(workspace),
  label: "Back to home",
});

/** Server-safe, so a page renders it itself when its primary read finds nothing. */
export const ErrorState = ({ actions, back, message, title, withHeader }: ErrorStateProps) => (
  <>
    {withHeader ? <PageHeader title={title} /> : null}
    <div className="flex flex-col items-center gap-3 p-12 text-center text-sm text-muted-foreground">
      {withHeader ? null : <p className="font-medium text-foreground">{title}</p>}
      <p className="max-w-md text-balance">{message}</p>
      <div className="flex items-center gap-2">
        {actions}
        {back === null ? null : (
          <Link href={back.href} className={buttonVariants({ size: "sm", variant: "outline" })}>
            {back.label}
          </Link>
        )}
      </div>
    </div>
  </>
);

const FAILURE_TITLES: Record<Failure["kind"], string> = {
  blocked: "Not available",
  forbidden: "Not allowed",
  invalid: "Not found",
  missing: "Not found",
  stale: "Out of date",
  transient: "Something went wrong",
  unconfirmed: "Maybe saved",
};

/** A page's input that doesn't parse is a malformed id or slug: its details mean nothing to a person. */
const MALFORMED_LINK_MESSAGE = "This page doesn't exist. Check the link and try again.";

/** Server-safe: a page's failed read with its way back, and `actions` (a client's Try again). */
export const FailureState = ({
  actions,
  back,
  failure,
  withHeader,
}: Omit<ErrorStateProps, "message" | "title"> & { failure: Failure }) => (
  <ErrorState
    actions={actions}
    back={back}
    message={failure.kind === "invalid" ? MALFORMED_LINK_MESSAGE : failure.message}
    title={FAILURE_TITLES[failure.kind]}
    withHeader={withHeader}
  />
);
