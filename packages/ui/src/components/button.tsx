import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { Spinner } from "@repo/ui/components/spinner";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";

const buttonClasses = cva(
  "group/button relative inline-flex shrink-0 items-center justify-center rounded-(--control-radius) text-(length:--ui-text) font-medium whitespace-nowrap transition-[background-color,color,box-shadow,scale,opacity] duration-140 ease-enter outline-none select-none focus-visible:ring-2 focus-visible:ring-ring active:scale-97 disabled:pointer-events-none disabled:opacity-40 data-disabled:pointer-events-none data-disabled:opacity-40 aria-invalid:shadow-(--edge-invalid) [--icon:--spacing(4)] [--pad-icon:min(--spacing(2.5),calc((var(--h)-var(--icon))/2))] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-(--icon)",
  {
    compoundVariants: [
      {
        className:
          "text-transparent aria-expanded:text-transparent disabled:text-transparent data-disabled:text-transparent",
        loading: true,
      },
      {
        className:
          "[&>:first-child]:text-primary-foreground disabled:bg-primary data-disabled:bg-primary",
        loading: true,
        variant: "default",
      },
      { className: "[&>:first-child]:text-destructive", loading: true, variant: "destructive" },
      { className: "[&>:first-child]:text-foreground", loading: true, variant: "secondary" },
      { className: "[&>:first-child]:text-foreground", loading: true, variant: "field" },
      { className: "[&>:first-child]:text-foreground", loading: true, variant: "ghost" },
      { className: "[&>:first-child]:text-primary", loading: true, variant: "link" },
    ],
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      loading: {
        true: "disabled:opacity-100 data-disabled:opacity-100 [&>:not(:first-child)]:invisible",
      },
      size: {
        default:
          "h-(--h) gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-(--pad-icon) has-data-[icon=inline-start]:pl-(--pad-icon) [--h:var(--control)]",
        icon: "size-(--control) active:scale-94",
        "icon-2xs":
          "size-5 rounded-sm after:absolute after:top-1/2 after:left-1/2 after:size-6 after:-translate-1/2 active:scale-94 [&_svg:not([class*='size-'])]:size-3.5",
        "icon-lg": "size-10 active:scale-94",
        "icon-sm": "size-7 active:scale-94 touch:size-(--control)",
        "icon-xs": "size-6 active:scale-94 [&_svg:not([class*='size-'])]:size-3.5",
        inline: "gap-1 text-xs [&_svg:not([class*='size-'])]:size-3.5",
        "inline-sm": "gap-1.5 touch:h-(--control) [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-10 gap-1.5 px-3",
        pill: "h-7 gap-1.5 rounded-full px-2.5 touch:h-(--control) [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-(--h) gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-(--pad-icon) has-data-[icon=inline-start]:pl-(--pad-icon) [--h:--spacing(7)] [--icon:--spacing(3.5)] touch:[--h:var(--control)]",
        "sm-flush": "h-7 gap-1.5 touch:h-(--control) [&_svg:not([class*='size-'])]:size-3.5",
        "sm-to-icon":
          "h-(--h) gap-1.5 px-2.5 max-sm:w-(--control) max-sm:px-0 sm:has-data-[icon=inline-start]:pl-(--pad-icon) [--h:--spacing(7)] [--icon:--spacing(3.5)] touch:[--h:var(--control)]",
        tag: "gap-1 rounded-md px-1.5 py-0.5 text-xs font-normal",
        xs: "h-(--h) gap-1 px-2 text-xs has-data-[icon=inline-end]:pr-(--pad-icon) has-data-[icon=inline-start]:pl-(--pad-icon) [--h:--spacing(6)] [--icon:--spacing(3.5)]",
      },
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary/91 disabled:bg-fill-strong disabled:text-muted-foreground disabled:opacity-100 data-disabled:bg-fill-strong data-disabled:text-muted-foreground data-disabled:opacity-100",
        destructive:
          "bg-destructive/8 text-destructive hover:bg-destructive/12 dark:bg-destructive/14 dark:hover:bg-destructive/20",
        "destructive-link": "text-destructive underline-offset-4 hover:underline",
        field:
          "bg-card font-normal text-foreground dark:bg-muted shadow-(--edge) hover:shadow-(--edge-hover) aria-expanded:shadow-(--edge-focus)",
        ghost:
          "text-muted-foreground hover:bg-fill-hover hover:text-foreground aria-expanded:bg-fill-hover aria-expanded:text-foreground aria-pressed:bg-fill-selected aria-pressed:text-foreground",
        link: "text-primary underline-offset-4 hover:underline",
        outline: "border text-muted-foreground hover:bg-muted",
        secondary:
          "bg-card text-foreground dark:bg-muted shadow-(--edge) hover:shadow-(--edge-hover) aria-expanded:shadow-(--edge-focus)",
        soft: "bg-fill-hover text-foreground hover:bg-fill-selected aria-expanded:bg-fill-selected",
        subtle: "text-subtle-foreground hover:bg-fill-hover hover:text-foreground",
        tab: "text-subtle-foreground hover:bg-fill-strong hover:text-foreground",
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
      <span className="pointer-events-none absolute inset-0 grid place-items-center">
        <Spinner className="size-4" />
      </span>
    )}
    {children}
  </ButtonPrimitive>
);

export { Button, buttonVariants };
