import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { Spinner } from "@repo/ui/components/spinner";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";

const buttonClasses = cva(
  "group/button relative inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 data-disabled:pointer-events-none data-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    compoundVariants: [
      { className: "[&>:first-child]:text-primary-foreground", loading: true, variant: "default" },
      { className: "[&>:first-child]:text-destructive", loading: true, variant: "destructive" },
      { className: "[&>:first-child]:text-foreground", loading: true, variant: "outline" },
      {
        className: "[&>:first-child]:text-secondary-foreground",
        loading: true,
        variant: "secondary",
      },
      { className: "[&>:first-child]:text-foreground", loading: true, variant: "ghost" },
      { className: "[&>:first-child]:text-primary", loading: true, variant: "link" },
    ],
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      loading: {
        true: "text-transparent! disabled:opacity-100 data-disabled:opacity-100 [&>:not(:first-child)]:invisible",
      },
      size: {
        default:
          "h-9 gap-1.5 px-2.5 in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-9",
        "icon-lg": "size-10",
        "icon-sm":
          "size-7 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-md",
        "icon-xs":
          "size-6 rounded-[min(var(--radius-md),8px)] in-data-[slot=button-group]:rounded-md [&_svg:not([class*='size-'])]:size-3",
        lg: "h-10 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        sm: "h-7 gap-1.5 rounded-[min(var(--radius-md),10px)] px-2.5 text-(length:--ui-text) in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),8px)] px-2 text-xs in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
      },
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/85",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        link: "text-primary underline-offset-4 hover:underline",
        outline:
          "border-border bg-background shadow-xs hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-border aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
      },
    },
  },
);

/**
 * A button's classes, merged so a size's or the caller's class beats the base's: a link styled as
 * a button gets no `cn` of its own.
 */
const buttonVariants = (props?: Parameters<typeof buttonClasses>[0]) => cn(buttonClasses(props));

type ButtonProps = ButtonPrimitive.Props &
  VariantProps<typeof buttonClasses> & {
    loading?: boolean;
  };

/**
 * A button. `loading` disables it and shows a spinner, and keeps it focusable while it waits
 * (`focusableWhenDisabled`): the person who pressed it keeps their place, and pressing it again
 * does nothing. Not for links: style a link with `buttonVariants` instead.
 */
const Button = ({
  className,
  variant = "default",
  size = "default",
  loading,
  disabled,
  focusableWhenDisabled,
  children,
  ...props
}: ButtonProps) => (
  <ButtonPrimitive
    data-slot="button"
    className={buttonVariants({ className, loading, size, variant })}
    disabled={loading === true || disabled}
    focusableWhenDisabled={loading === true || focusableWhenDisabled}
    {...props}
  >
    {loading === true && (
      <span className="pointer-events-none absolute inset-0 grid place-items-center rounded-md">
        <Spinner className="size-4" />
      </span>
    )}
    {children}
  </ButtonPrimitive>
);

export { Button, buttonVariants };
