import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";

import { AuthForm } from "@/app/(auth)/_components/auth-form";
import type { SearchParamValue } from "@/app/(auth)/_components/next-path";
import { safeNextPath } from "@/app/(auth)/_components/next-path";

export const metadata: Metadata = {
  title: "Login",
};

interface PageProps {
  searchParams: Promise<{ next?: SearchParamValue }>;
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
      <Link href="/auth/register" className="underline">
        Register
      </Link>
    </p>
  </div>
);

export default Page;
