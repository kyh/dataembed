import { cn } from "cn";
import { LockIcon } from "lucide-react";
import type { ReactNode } from "react";

/** Says why a member sees a setting without the controls to change it. */
export const AdminOnlyNote = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <p className={cn("flex items-start gap-2 text-sm text-muted-foreground", className)}>
    <LockIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
    {children}
  </p>
);
