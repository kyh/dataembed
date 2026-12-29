import { Input as InputPrimitive } from "@base-ui/react/input";
import { cn } from "cn";

const Input = ({
  className,
  variant = "default",
  ...props
}: InputPrimitive.Props & { variant?: "default" | "code" }) => (
  <InputPrimitive
    data-slot="input"
    className={cn(
      "h-(--field-height) w-full min-w-0 rounded-md bg-field shadow-(--edge) transition-shadow duration-140 outline-none hover:shadow-(--edge-hover) px-2.5 py-1 text-base file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-subtle-foreground focus-visible:shadow-(--edge-focus) disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-55 aria-invalid:shadow-(--edge-invalid) md:text-(length:--ui-text)",
      variant === "code" && "font-mono",
      className,
    )}
    {...props}
  />
);

export { Input };
