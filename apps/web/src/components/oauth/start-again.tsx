/**
 * An OAuth page opened without a live authorization: no signed query, one that doesn't verify or
 * has expired, or an app that can no longer connect. Nothing can be resumed from here; the app
 * starts it again.
 */
export const StartAgain = () => (
  <div className="flex flex-col gap-2 text-center">
    <h1 className="text-xl font-semibold tracking-tight text-balance">
      This connection request can&apos;t continue
    </h1>
    <p className="text-sm text-balance text-muted-foreground">
      It expired, or its link is incomplete. Go back to the app you were connecting and start again
      from there.
    </p>
  </div>
);
