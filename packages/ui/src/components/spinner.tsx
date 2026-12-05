import { cn } from "cn";
import { Loader2Icon } from "lucide-react";

/** A spinning loader (the registry's spinner); it keeps turning under reduced motion, since it is progress feedback. */
export const Spinner = ({ className, ...props }: React.ComponentProps<"svg">) => (
  <Loader2Icon
    data-slot="spinner"
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the status role sits on the icon itself, as in the registry, so callers size and color it directly
    role="status"
    aria-label="Loading"
    className={cn("size-4 animate-spin", className)}
    {...props}
  />
);
