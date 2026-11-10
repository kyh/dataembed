import { Suspense } from "react";
import Link from "next/link";
import { githubSignInEnabled } from "@repo/service/auth/auth";

import { AuthForm } from "./auth-form";
import type { PageSearchParams } from "@/auth/next-path";
import { authPageHref, oauthQueryOf, safeNextPath } from "@/auth/next-path";
import { attemptOnLoad } from "./sign-in-attempt";

interface AuthPageProps {
  searchParams: Promise<PageSearchParams>;
}

type AuthFormType = "login" | "register";

const Form = async ({ searchParams, type }: AuthPageProps & { type: AuthFormType }) => {
  const params = await searchParams;
  return (
    <AuthForm
      type={type}
      githubEnabled={githubSignInEnabled}
      nextPath={safeNextPath(params.next)}
      initial={attemptOnLoad(params)}
    />
  );
};

/**
 * `?next=` and `?error=` are read on the server, not with useSearchParams, so the whole form
 * arrives in one piece, streamed behind Suspense while the heading stays in the prerendered shell.
 */
export const AuthFormSlot = ({ searchParams, type }: AuthPageProps & { type: AuthFormType }) => (
  <Suspense fallback={<div className="min-h-64" />}>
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
    <Link href={authPageHref(page, params.next, oauthQueryOf(params))} className="underline">
      {label}
    </Link>
  );
};

/** Keeps `?next=`, so an invite link opened signed out still lands back on it. */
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
