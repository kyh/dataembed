import { cn } from "cn";

const Skeleton = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="skeleton"
    className={cn(
      "relative overflow-hidden rounded-(--control-radius) bg-fill-selected after:absolute after:inset-0 after:-translate-x-full after:animate-sheen after:bg-linear-to-r after:from-transparent after:via-(--sheen) after:to-transparent",
      className,
    )}
    {...props}
  />
);

export { Skeleton };
