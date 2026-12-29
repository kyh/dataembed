import type { Scope } from "@repo/contract/access";
import { Badge } from "@repo/ui/components/badge";

/** A key's or a connected app's scope in a list; null when its stored scopes name no level. */
export const ScopeBadge = ({ scope }: { scope: Scope | null }) =>
  scope === null ? (
    <Badge variant="secondary">No scope</Badge>
  ) : (
    <Badge variant="outline">
      <span className="font-mono font-normal">{scope}</span>
    </Badge>
  );
