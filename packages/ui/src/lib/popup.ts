/** What a menu, a select's list and a popover share: the surface that floats, and how it enters. */
export const POPUP =
  "z-50 origin-(--transform-origin) rounded-(--pop-radius) bg-popover text-popover-foreground shadow-pop outline-none duration-220 ease-enter data-[side=bottom]:slide-in-from-top-1 data-[side=inline-end]:slide-in-from-left-1 data-[side=inline-start]:slide-in-from-right-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-96 data-closed:animate-out data-closed:duration-120 data-closed:fade-out-0 data-closed:zoom-out-98";

/** A popup that lists rows, its highlight sliding between them. */
export const LIST_POPUP = `${POPUP} glide max-h-(--available-height) overflow-x-hidden overflow-y-auto p-1`;

/** A row of a menu or a select's list. */
export const LIST_ROW =
  "relative flex min-h-8 cursor-default items-center gap-2.25 rounded-lg px-2.5 py-1 text-(length:--ui-text) outline-hidden transition-colors duration-120 select-none touch:min-h-10 data-disabled:pointer-events-none data-disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.75";
