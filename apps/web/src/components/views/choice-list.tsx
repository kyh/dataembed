import { Icon } from "@repo/ui/components/icon";
import { Spinner } from "@repo/ui/components/spinner";
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

/** Things to start from, one a row: each child a `ChoiceItem`. */
export const ChoiceList = ({ children, label }: { children: ReactNode; label: string }) => (
  <ul aria-label={label} className="w-full divide-y overflow-clip raised">
    {children}
  </ul>
);

/**
 * `onLook`: the row is pointed at or focused, before it is picked. `looked`: its preview is the one
 * that shows, so it alone is lit. Its child has `CHOICE_ROW`.
 */
export const ChoiceItem = ({
  children,
  looked,
  onLook,
}: {
  children: ReactNode;
  looked: boolean;
  onLook: () => void;
}) => (
  // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- it only watches the button or link inside it, to preview what that one picks
  <li
    data-looked={looked}
    className="group/item"
    onPointerEnter={onLook}
    onPointerMove={onLook}
    onFocus={onLook}
  >
    {children}
  </li>
);

export const CHOICE_ROW =
  "group/choice flex w-full items-center gap-3 px-3.5 py-2.5 text-start transition-colors duration-120 outline-none group-data-[looked=true]/item:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset disabled:opacity-60 aria-busy:opacity-100 aria-disabled:opacity-60";

export const ChoiceFace = ({
  description,
  icon,
  pending = false,
  title,
}: {
  description: string;
  icon: string;
  pending?: boolean;
  title: string;
}) => (
  <>
    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-card text-muted-foreground shadow-(--edge)">
      <Icon name={icon} className="size-3.75" />
    </span>
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-(length:--ui-text) leading-5 font-medium">{title}</span>
      <span className="line-clamp-2 text-xs leading-4.5 text-muted-foreground">{description}</span>
    </span>
    {pending ? (
      <Spinner className="size-4 shrink-0" />
    ) : (
      <ChevronRightIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-subtle-foreground opacity-0 transition-opacity duration-120 group-data-[looked=true]/item:opacity-100 touch:opacity-100"
      />
    )}
  </>
);
