import { Badge } from "@repo/ui/components/badge";

import type { Scope } from "@repo/contract/access";

/** A key's or a connected app's scope in a list; one from before the levels holds none it can use. */
export const ScopeBadge = ({ scope }: { scope: Scope | null }) =>
  scope === null ? (
    <Badge variant="secondary">No scope</Badge>
  ) : (
    <Badge variant="outline" className="font-mono font-normal">
      {scope}
    </Badge>
  );
