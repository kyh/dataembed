import type { AppIdentity as ConnectingApp } from "@repo/contract/connected-app/connected-app-schema";
import { BadgeCheckIcon, TriangleAlertIcon } from "lucide-react";

/**
 * Who is asking, as far as anyone can tell: an app verified through its client id metadata
 * document shows the domain that vouches for it; one that registered itself is "Unverified", and
 * its name is only its own claim, so where it receives access is shown prominently instead (no
 * logo: that would be its claim too).
 */
export const AppIdentity = ({ app, redirectTo }: { app: ConnectingApp; redirectTo: string }) =>
  app.verifiedDomain !== null && app.verifiedDomain !== "" ? (
    <p className="flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
      <BadgeCheckIcon className="size-4 text-emerald-600" aria-hidden="true" />
      Verified: {app.verifiedDomain}
    </p>
  ) : (
    <div className="flex flex-col gap-1 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-left text-sm">
      <p className="flex items-center gap-1.5 font-medium">
        <TriangleAlertIcon className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
        Unverified app
      </p>
      <p className="text-muted-foreground">
        “{app.name}” is the name it gave itself. Access goes to{" "}
        <span className="font-mono font-medium text-foreground [overflow-wrap:anywhere]">
          {redirectTo}
        </span>
        : only continue if you started this from an app you trust.
      </p>
    </div>
  );
