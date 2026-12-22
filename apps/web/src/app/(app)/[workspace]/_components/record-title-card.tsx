import type { DataObject } from "@repo/contract/object/object-schema";
import { Icon } from "@repo/ui/components/icon";

/** The record's title and its object, at the head of the record page's main column. */
export const RecordTitleCard = ({ object, title }: { object: DataObject; title: string }) => (
  <div className="flex items-center gap-3">
    <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-muted">
      <Icon name={object.icon} className="size-5 text-muted-foreground" />
    </span>
    <div className="min-w-0">
      <h2 className="truncate text-lg font-medium">{title}</h2>
      <p className="text-(length:--ui-text) text-muted-foreground">{object.labelSingular}</p>
    </div>
  </div>
);
