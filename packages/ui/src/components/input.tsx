import { Input as InputPrimitive } from "@base-ui/react/input";
import { cn } from "cn";

const Input = ({ className, ...props }: InputPrimitive.Props) => (
  <InputPrimitive
    data-slot="input"
    className={cn(
      "h-(--field-height) w-full min-w-0 rounded-md border border-input bg-field px-2.5 py-1 text-base transition-[color,border-color,box-shadow] duration-150 outline-none hover:border-foreground/25 file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-subtle-foreground focus-visible:border-foreground/25 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-(length:--ui-text) dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
      className,
    )}
    {...props}
  />
);

export { Input };
