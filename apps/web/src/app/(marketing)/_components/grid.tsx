import type { ReactNode } from "react";
import { cn } from "cn";

/** The 12-column layout grid: children size themselves with `col-span-*`. */
export const Grid = ({
  tag: Tag = "div",
  className,
  children,
}: {
  tag?: "div" | "ul" | "ol";
  className?: string;
  children: ReactNode;
}) => <Tag className={cn("grid grid-cols-12 gap-x-6", className)}>{children}</Tag>;
