"use client";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Textarea } from "@repo/ui/components/textarea";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import * as React from "react";

const FIELD_EDGE =
  "shadow-(--edge) hover:shadow-(--edge-hover) has-[[data-slot=input-group-control]:focus-visible]:shadow-(--edge-focus) has-[[data-slot][aria-invalid=true]]:shadow-(--edge-invalid)";

const inputGroupVariants = cva(
  "group/input-group relative flex w-full min-w-0 items-center transition-shadow duration-140 outline-none has-[>[data-align=block-end]]:h-auto has-[>[data-align=block-end]]:flex-col has-[>[data-align=block-start]]:h-auto has-[>[data-align=block-start]]:flex-col has-[>textarea]:h-auto has-[>[data-align=block-end]]:[&>input]:pt-3 has-[>[data-align=block-start]]:[&>input]:pb-3 has-[>[data-align=inline-end]]:[&>input]:pr-1.5 has-[>[data-align=inline-start]]:[&>input]:pl-1.5",
  {
    defaultVariants: {
      variant: "default",
    },
    variants: {
      variant: {
        bare: "",
        command: "h-12 *:data-[slot=input-group-addon]:pl-3.5",
        default: `h-(--field-height) rounded-md bg-field ${FIELD_EDGE}`,
        prominent: `h-11 rounded-xl bg-card ${FIELD_EDGE}`,
      },
    },
  },
);

/* oxlint-disable jsx-a11y/prefer-tag-over-role -- a fieldset carries its own border, padding and min-inline-size; the group role on a div keeps the input's box model */
const InputGroup = ({
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof inputGroupVariants>) => (
  <div
    data-slot="input-group"
    role="group"
    className={cn(inputGroupVariants({ variant }), className)}
    {...props}
  />
);

const inputGroupAddonVariants = cva(
  "flex h-auto cursor-text items-center justify-center gap-2 py-1.5 text-(length:--ui-text) font-medium text-subtle-foreground select-none group-data-[disabled=true]/input-group:opacity-50 [&>kbd]:rounded-sm [&>svg:not([class*='size-'])]:size-4",
  {
    defaultVariants: {
      align: "inline-start",
    },
    variants: {
      align: {
        "block-end":
          "order-last w-full justify-start px-2.5 pb-2 group-has-[>input]/input-group:pb-2 [.border-t]:pt-2",
        "block-start":
          "order-first w-full justify-start px-2.5 pt-2 group-has-[>input]/input-group:pt-2 [.border-b]:pb-2",
        "inline-end": "order-last pr-2 has-[>button]:-mr-1 has-[>kbd]:-mr-0.5",
        "inline-start": "order-first pl-2 has-[>button]:-ml-1 has-[>kbd]:-ml-0.5",
      },
    },
  },
);

const InputGroupAddon = ({
  className,
  align = "inline-start",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof inputGroupAddonVariants>) => (
  // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- pointer convenience only: the click forwards focus to the input, which is itself keyboard reachable
  <div
    role="group"
    data-slot="input-group-addon"
    data-align={align}
    className={cn(inputGroupAddonVariants({ align }), className)}
    onClick={(e) => {
      if (e.target instanceof HTMLElement && e.target.closest("button")) {
        return;
      }

      e.currentTarget.parentElement
        ?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea")
        ?.focus();
    }}
    {...props}
  />
);
/* oxlint-enable jsx-a11y/prefer-tag-over-role */

const inputGroupButtonVariants = cva("flex items-center gap-2 text-sm shadow-none", {
  defaultVariants: {
    size: "xs",
  },
  variants: {
    size: {
      "icon-sm": "size-8 p-0 has-[>svg]:p-0",
      "icon-xs": "size-6 rounded-sm p-0 has-[>svg]:p-0",
      sm: "",
      xs: "h-6 gap-1 rounded-sm px-1.5 [&>svg:not([class*='size-'])]:size-3.5",
    },
  },
});

const InputGroupButton = ({
  className,
  type = "button",
  variant = "ghost",
  size = "xs",
  ...props
}: Omit<React.ComponentProps<typeof Button>, "size" | "type"> &
  VariantProps<typeof inputGroupButtonVariants> & {
    type?: "button" | "submit" | "reset";
  }) => (
  <Button
    type={type}
    data-size={size}
    variant={variant}
    className={cn(inputGroupButtonVariants({ size }), className)}
    {...props}
  />
);

const InputGroupInput = ({ className, ...props }: React.ComponentProps<"input">) => (
  <Input
    data-slot="input-group-control"
    className={cn(
      "flex-1 rounded-none bg-transparent shadow-none hover:shadow-none focus-visible:shadow-none aria-invalid:shadow-none",
      className,
    )}
    {...props}
  />
);

const InputGroupTextarea = ({ className, ...props }: React.ComponentProps<"textarea">) => (
  <Textarea
    data-slot="input-group-control"
    className={cn(
      "flex-1 resize-none rounded-none bg-transparent py-2 shadow-none hover:shadow-none focus-visible:shadow-none aria-invalid:shadow-none",
      className,
    )}
    {...props}
  />
);

export { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupTextarea };
