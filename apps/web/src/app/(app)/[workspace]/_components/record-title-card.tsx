import { Icon } from "@repo/ui/components/icon";

import type { CrmObject } from "@repo/contract/object/object-schema";

/** The record's title and its object, above the record sidebar's sections. */
export const RecordTitleCard = ({ object, title }: { object: CrmObject; title: string }) => (
  <div className="mb-4 flex items-center gap-3">
    <span className="flex size-10 items-center justify-center rounded-lg border bg-muted/40">
      <Icon name={object.icon} className="size-5 text-muted-foreground" />
    </span>
    <div className="min-w-0">
      <h2 className="truncate text-lg font-semibold">{title}</h2>
      <p className="text-xs text-muted-foreground">{object.labelSingular}</p>
    </div>
  </div>
);
