import type { ReactNode } from "react";
import Link from "next/link";
import { buttonVariants } from "@repo/ui/components/button";

import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";

/**
 * The way out of the invitation page, to the workspace the person used last: a link styled as a
 * button, so it is announced as a link.
 */
export const HomeButton = () => (
  <Link href={APP_ENTRY_PATH} className={buttonVariants({ variant: "outline" })}>
    Go to your workspace
  </Link>
);

/**
 * One state of the invitation page: what it is, what it means, and what to do next. Server-safe,
 * so the page renders the signed-out and unknown states itself.
 */
export const InvitationPanel = ({
  actions,
  children,
  title,
}: {
  actions?: ReactNode;
  children?: ReactNode;
  title: ReactNode;
}) => (
  <div className="flex flex-col gap-6 text-center">
    <div className="flex flex-col gap-2">
      <h1 className="text-xl font-semibold tracking-tight text-balance">{title}</h1>
      {children ? (
        <div className="flex flex-col gap-1 text-sm text-balance text-muted-foreground">
          {children}
        </div>
      ) : null}
    </div>
    {actions ? <div className="flex flex-col gap-2">{actions}</div> : null}
  </div>
);
