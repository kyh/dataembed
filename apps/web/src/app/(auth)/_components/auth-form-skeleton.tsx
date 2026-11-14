import { Skeleton } from "@repo/ui/components/skeleton";

import type { AuthFormType } from "./auth-form";
import { SignUpTerms } from "./auth-form";

/**
 * A text field's box: its input and, with a hint, the hint's line. The line bar sets
 * FieldDescription's type so that `h-lh` is exactly as tall as the hint it holds.
 */
const FieldSkeleton = ({ hint = false }: { hint?: boolean }) =>
  hint ? (
    <div className="grid gap-1">
      <Skeleton className="h-9" />
      <Skeleton className="h-lh w-36 text-sm leading-normal" />
    </div>
  ) : (
    <Skeleton className="h-9" />
  );

/**
 * Holds AuthForm's place, box for box, while its page reads the request: as a deployment that
 * sends email and has no GitHub sign-in renders it. One that differs shifts once, by the GitHub
 * button or the reset link.
 */
export const AuthFormSkeleton = ({ type }: { type: AuthFormType }) => (
  <div className="grid gap-6">
    <div className="grid gap-2">
      <FieldSkeleton />
      <FieldSkeleton hint={type === "register"} />
      <Skeleton className="h-9" />
    </div>
    {type === "login" ? <Skeleton className="mx-auto h-5 w-28" /> : <SignUpTerms />}
  </div>
);

/** Holds UpdatePasswordForm's place, box for box, while its page reads the reset token. */
export const UpdatePasswordFormSkeleton = () => (
  <div className="grid gap-4">
    <FieldSkeleton hint />
    <Skeleton className="h-9" />
  </div>
);
