import { cn } from "cn";

const Skeleton = ({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & { variant?: "default" | "pulse" }) => (
  <div
    data-slot="skeleton"
    className={cn(
      "relative overflow-hidden rounded-(--control-radius) bg-fill-selected after:absolute after:inset-0 after:-translate-x-full after:animate-sheen after:bg-linear-to-r after:from-transparent after:via-(--sheen) after:to-transparent",
      variant === "pulse" && "animate-pulse rounded-lg bg-muted after:hidden",
      className,
    )}
    {...props}
  />
);

export { Skeleton };
