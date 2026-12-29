"use client";

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";

const Tabs = ({ className, orientation = "horizontal", ...props }: TabsPrimitive.Root.Props) => (
  <TabsPrimitive.Root
    data-slot="tabs"
    data-orientation={orientation}
    orientation={orientation}
    className={cn("group/tabs flex gap-2 data-horizontal:flex-col", className)}
    {...props}
  />
);

const tabsListVariants = cva(
  "group/tabs-list relative isolate inline-flex w-fit items-center justify-center text-muted-foreground group-data-horizontal/tabs:h-7 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col touch:group-data-horizontal/tabs:h-(--control)",
  {
    defaultVariants: {
      variant: "default",
    },
    variants: {
      variant: {
        default: "rounded-lg bg-fill-hover p-0.5",
        line: "gap-0.5",
      },
    },
  },
);

const TabsList = ({
  className,
  indicator = "slide",
  variant = "default",
  children,
  ...props
}: TabsPrimitive.List.Props &
  VariantProps<typeof tabsListVariants> & {
    /** `none` for tabs that mark the active one themselves. */
    indicator?: "none" | "slide";
  }) => (
  <TabsPrimitive.List
    data-slot="tabs-list"
    data-variant={variant}
    className={cn(tabsListVariants({ variant }), className)}
    {...props}
  >
    {children}
    {indicator === "slide" ? (
      <TabsPrimitive.Indicator
        data-slot="tabs-indicator"
        className="absolute top-0 left-0 -z-1 h-(--active-tab-height) w-(--active-tab-width) translate-x-(--active-tab-left) translate-y-(--active-tab-top) rounded-(--control-radius) transition-[translate,width] duration-200 ease-enter group-data-[variant=default]/tabs-list:bg-card group-data-[variant=default]/tabs-list:shadow-(--edge) group-data-[variant=line]/tabs-list:bg-fill-selected dark:group-data-[variant=default]/tabs-list:bg-muted"
      />
    ) : null}
  </TabsPrimitive.List>
);

const TabsTrigger = ({ className, ...props }: TabsPrimitive.Tab.Props) => (
  <TabsPrimitive.Tab
    data-slot="tabs-trigger"
    className={cn(
      "relative inline-flex h-full flex-1 items-center justify-center gap-1.5 rounded-(--control-radius) px-2.5 text-(length:--ui-text) font-medium whitespace-nowrap transition-colors duration-90 outline-none group-data-vertical/tabs:h-6 group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start group-data-[variant=line]/tabs-list:flex-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-40 aria-disabled:pointer-events-none aria-disabled:opacity-40 data-active:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
      className,
    )}
    {...props}
  />
);

const TabsContent = ({ className, ...props }: TabsPrimitive.Panel.Props) => (
  <TabsPrimitive.Panel
    data-slot="tabs-content"
    className={cn("flex-1 text-(length:--ui-text) outline-none", className)}
    {...props}
  />
);

export { Tabs, TabsContent, TabsList, TabsTrigger, tabsListVariants };
