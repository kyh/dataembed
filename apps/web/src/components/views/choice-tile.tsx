import { Icon } from "@repo/ui/components/icon";
import { Spinner } from "@repo/ui/components/spinner";
import { tileVariants } from "@repo/ui/components/tile";

/** One of a grid of things to start from, such as a demo's data: a button or link with a ChoiceFace. */
export const CHOICE_TILE = tileVariants({
  className:
    "size-full flex-col text-start enabled:hover:shadow-(--edge-hover) disabled:opacity-60 aria-busy:opacity-100 aria-disabled:opacity-60",
});

/** `picture` stands in for the icon. */
export const ChoiceFace = ({
  description,
  icon,
  pending = false,
  picture,
  title,
}: {
  description: string;
  icon: string;
  pending?: boolean;
  picture?: React.ReactNode;
  title: string;
}) => (
  <>
    {picture}
    <span className="flex w-full items-start gap-3 p-4">
      {picture === undefined ? (
        <span className="flex size-9 shrink-0 items-center justify-center rounded-(--control-radius) bg-fill-hover text-muted-foreground">
          {pending ? <Spinner className="size-4" /> : <Icon name={icon} className="size-4" />}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-(length:--ui-text) font-medium">{title}</span>
        <span className="line-clamp-3 text-xs text-muted-foreground">{description}</span>
      </span>
      {picture !== undefined && pending ? <Spinner className="size-4" /> : null}
    </span>
  </>
);
