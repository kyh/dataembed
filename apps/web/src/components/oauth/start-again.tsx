/**
 * An OAuth page opened without a live authorization: no signed query, an expired one, or no
 * workspace picked. Nothing can be resumed from here; the app starts it again.
 */
export const StartAgain = () => (
  <div className="flex flex-col gap-2 text-center">
    <h1 className="text-xl font-semibold tracking-tight text-balance">
      This connection request has expired
    </h1>
    <p className="text-sm text-balance text-muted-foreground">
      Go back to the app you were connecting and start again from there.
    </p>
  </div>
);
