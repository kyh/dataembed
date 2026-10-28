import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";

import { AuthForm } from "@/app/(auth)/_components/auth-form";
import type { PageSearchParams } from "@/app/(auth)/_components/next-path";
import { authPageHref, oauthQueryOf, safeNextPath } from "@/app/(auth)/_components/next-path";

export const metadata: Metadata = {
  title: "Login",
};

interface PageProps {
  searchParams: Promise<PageSearchParams>;
}

// `?next=` is read on the server rather than with useSearchParams in the form,
// so the whole form, "Continue with GitHub" included, arrives in one piece. It
// is URL data, so the form streams in behind Suspense while the heading and
// links stay in the prerendered shell.
const Form = async ({ searchParams }: PageProps) => {
  const { next } = await searchParams;
  const githubEnabled = Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);
  return <AuthForm type="login" githubEnabled={githubEnabled} nextPath={safeNextPath(next)} />;
};

// Keeps `?next=` when switching forms, so someone who opens an invite link signed out and then
// registers (or signs in) still lands back on it; likewise an app's OAuth sign-in. The plain link
// is the prerendered fallback.
const RegisterLink = async ({ searchParams }: PageProps) => {
  const params = await searchParams;
  return (
    <Link
      href={authPageHref("/auth/register", params.next, oauthQueryOf(params))}
      className="underline"
    >
      Register
    </Link>
  );
};

const Page = ({ searchParams }: PageProps) => (
  <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[350px]">
    <div className="flex flex-col text-center">
      <h1 className="text-lg font-light">Welcome back</h1>
    </div>
    <Suspense fallback={<div className="min-h-64" />}>
      <Form searchParams={searchParams} />
    </Suspense>
    <p className="text-muted-foreground px-8 text-center text-sm">
      <Link href="/auth/password-reset" className="underline">
        Forgot password?
      </Link>
    </p>
    <p className="text-muted-foreground px-8 text-center text-sm">
      Don&apos;t have an account?{" "}
      <Suspense
        fallback={
          <Link href="/auth/register" className="underline">
            Register
          </Link>
        }
      >
        <RegisterLink searchParams={searchParams} />
      </Suspense>
    </p>
  </div>
);

export default Page;
