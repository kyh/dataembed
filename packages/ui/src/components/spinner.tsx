import { cn } from "cn";

/** An arc turning on its faint ring; it keeps turning under reduced motion, since it is progress feedback. */
export const Spinner = ({ className, ...props }: React.ComponentProps<"svg">) => (
  <svg
    viewBox="0 0 16 16"
    data-slot="spinner"
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the status role sits on the icon itself, as in the registry, so callers size and color it directly
    role="status"
    aria-label="Loading"
    className={cn(
      "size-4 animate-spin fill-none stroke-current stroke-[1.8] [animation-duration:800ms]",
      className,
    )}
    {...props}
  >
    <circle cx="8" cy="8" r="6" strokeOpacity="0.18" />
    <path d="M8 2a6 6 0 0 1 6 6" strokeLinecap="round" />
  </svg>
);
