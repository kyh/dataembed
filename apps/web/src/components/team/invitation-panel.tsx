import type { ReactNode } from "react";

/** The invitation page's own path, where signing in or up comes back to. */
export const invitationPath = (invitationId: string): `/${string}` =>
  `/invite/${encodeURIComponent(invitationId)}`;

/** Registering, then coming back to `next` (as `loginPathFor` does for signing in). */
export const registerPathFor = (next: `/${string}`): string =>
  `/auth/register?next=${encodeURIComponent(next)}`;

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
