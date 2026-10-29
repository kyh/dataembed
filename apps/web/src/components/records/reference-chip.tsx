import Link from "next/link";
import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { recordHref } from "@repo/contract/record/record-schema";
import { AppIcon } from "@/components/app/app-icon";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";

const referenceValueSchema = z.union([z.string().min(1), z.number()]);

/** A reference attribute's value is the target record's id (text or a number key). */
export const referenceIdOf = (value: JsonValue | undefined): string | null => {
  const parsed = referenceValueSchema.safeParse(value);
  return parsed.success ? String(parsed.data) : null;
};

interface ReferenceChipProps {
  label: string;
  recordId: string;
  /** Null when the target object isn't known to this page (no link then). */
  target: CrmObject | null;
}

const CHIP_CLASS =
  "inline-flex h-5 max-w-full min-w-0 items-center gap-1 rounded-md border bg-muted/40 px-1.5 text-xs font-medium";

/** A link to a referenced record, shown as a compact chip with the target object's icon. */
export const ReferenceChip = ({ label, recordId, target }: ReferenceChipProps) => {
  const workspace = useWorkspaceSlug();
  if (!target || target.primaryKey === null) {
    return (
      <span className={CHIP_CLASS}>
        <span className="truncate">{label}</span>
      </span>
    );
  }
  return (
    <Link
      href={recordHref(workspace, target.slug, recordId)}
      className={`${CHIP_CLASS} outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50`}
      onClick={(event) => event.stopPropagation()}
    >
      <AppIcon name={target.icon} className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate">{label}</span>
    </Link>
  );
};
