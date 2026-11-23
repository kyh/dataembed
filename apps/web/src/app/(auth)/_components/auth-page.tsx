import { githubSignInEnabled, sendsEmail } from "@repo/service/auth/auth";
import Link from "next/link";
import { Suspense } from "react";

import type { PageSearchParams } from "@/auth/next-path";
import { authPageHref, oauthQueryOf, safeNextPath } from "@/auth/next-path";

import type { AuthFormType } from "./auth-form";
import { AuthForm } from "./auth-form";
import { AuthFormSkeleton } from "./auth-form-skeleton";
import { attemptOnLoad } from "./sign-in-attempt";

interface AuthPageProps {
  searchParams: Promise<PageSearchParams>;
}

const Form = async ({ searchParams, type }: AuthPageProps & { type: AuthFormType }) => {
  const params = await searchParams;

  return (
    <AuthForm
      type={type}
      githubEnabled={githubSignInEnabled}
      passwordResetEnabled={sendsEmail}
      nextPath={safeNextPath(params.next)}
      initial={attemptOnLoad(params)}
    />
  );
};

/**
 * `?next=` and `?error=` are read on the server, not with useSearchParams, so the whole form
 * arrives in one piece, with what the deployment offers (GitHub, a password reset), streamed into
 * a skeleton of its own size while the heading stays in the prerendered shell.
 */
export const ServerAuthForm = ({ searchParams, type }: AuthPageProps & { type: AuthFormType }) => (
  <Suspense fallback={<AuthFormSkeleton type={type} />}>
    <Form searchParams={searchParams} type={type} />
  </Suspense>
);

interface SwitchFormLinkProps extends AuthPageProps {
  label: string;
  page: "/auth/login" | "/auth/register";
}

const SwitchLink = async ({ label, page, searchParams }: SwitchFormLinkProps) => {
  const params = await searchParams;

  return (
    <Link
      href={authPageHref(page, params.next, oauthQueryOf(params))}
      className="text-foreground hover:text-muted-foreground duration-200"
    >
      {label}
    </Link>
  );
};

/** Keeps `?next=`, so an invite link opened signed out still lands back on it. */
export const SwitchFormLink = ({ label, page, searchParams }: SwitchFormLinkProps) => (
  <Suspense
    fallback={
      <Link href={page} className="text-foreground hover:text-muted-foreground duration-200">
        {label}
      </Link>
    }
  >
    <SwitchLink label={label} page={page} searchParams={searchParams} />
  </Suspense>
);
