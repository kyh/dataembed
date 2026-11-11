import { Loader2Icon } from "lucide-react";
import { cn } from "cn";

/** A spinning loader (the registry's spinner); it holds still under reduced motion. */
export const Spinner = ({ className, ...props }: React.ComponentProps<"svg">) => (
  <Loader2Icon
    data-slot="spinner"
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the status role sits on the icon itself, as in the registry, so callers size and color it directly
    role="status"
    aria-label="Loading"
    className={cn("size-4 animate-spin motion-reduce:animate-none", className)}
    {...props}
  />
);
