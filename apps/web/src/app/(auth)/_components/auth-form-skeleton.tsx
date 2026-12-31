import { Skeleton } from "@repo/ui/components/skeleton";

import type { AuthFormType } from "./auth-form.tsx";
import { SignUpTerms } from "./auth-form.tsx";

/**
 * Holds AuthForm's place, box for box, while its page reads the request: as a deployment that
 * sends email and has no Claude or ChatGPT sign-in renders it. One with either shifts once, by its
 * buttons.
 */
export const AuthFormSkeleton = ({ type }: { type: AuthFormType }) => (
  <div className="grid gap-6">
    <div className="grid gap-2">
      {type === "register" && <Skeleton className="h-9" />}
      <Skeleton className="h-9" />
      <Skeleton className="h-9" />
    </div>
    {type === "register" && <SignUpTerms />}
  </div>
);
