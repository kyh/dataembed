import { Suspense } from "react";
import Link from "next/link";
import { githubSignInEnabled } from "@repo/service/auth/auth";

import { authErrorCodeOf } from "./auth-error";
import { AuthForm } from "./auth-form";
import type { PageSearchParams } from "./next-path";
import { authPageHref, oauthQueryOf, safeNextPath } from "./next-path";

interface AuthPageProps {
  searchParams: Promise<PageSearchParams>;
}

type AuthFormType = "login" | "register";

const Form = async ({ searchParams, type }: AuthPageProps & { type: AuthFormType }) => {
  const { error, next } = await searchParams;
  return (
    <AuthForm
      type={type}
      githubEnabled={githubSignInEnabled}
      nextPath={safeNextPath(next)}
      errorCode={authErrorCodeOf(error)}
    />
  );
};

/**
 * The login or register form. `?next=` (and `?error=`, a sign-in better-auth sent back) is read on
 * the server rather than with useSearchParams in the form, so the whole form, "Continue with
 * GitHub" included, arrives in one piece. It is URL data, so the form streams in behind Suspense
 * while the heading and links stay in the prerendered shell.
 */
export const AuthFormSlot = ({ searchParams, type }: AuthPageProps & { type: AuthFormType }) => (
  <Suspense fallback={<div className="min-h-64" />}>
    <Form searchParams={searchParams} type={type} />
  </Suspense>
);

interface SwitchFormLinkProps extends AuthPageProps {
  label: string;
  /** The other auth page. */
  page: "/auth/login" | "/auth/register";
}

const SwitchLink = async ({ label, page, searchParams }: SwitchFormLinkProps) => {
  const params = await searchParams;
  return (
    <Link href={authPageHref(page, params.next, oauthQueryOf(params))} className="underline">
      {label}
    </Link>
  );
};

/**
 * The link to the other auth page. It keeps `?next=`, so someone who opens an invite link signed
 * out and then registers (or signs in) still lands back on it; likewise an app's OAuth sign-in.
 * The plain link is the prerendered fallback.
 */
export const SwitchFormLink = ({ label, page, searchParams }: SwitchFormLinkProps) => (
  <Suspense
    fallback={
      <Link href={page} className="underline">
        {label}
      </Link>
    }
  >
    <SwitchLink label={label} page={page} searchParams={searchParams} />
  </Suspense>
);
