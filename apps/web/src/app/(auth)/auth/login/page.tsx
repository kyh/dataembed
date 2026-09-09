import type { Metadata } from "next";
import Link from "next/link";

import { AuthForm } from "@/app/(auth)/_components/auth-form";
import type { SearchParamValue } from "@/app/(auth)/_components/next-path";
import { safeNextPath } from "@/app/(auth)/_components/next-path";

export const metadata: Metadata = {
  title: "Login",
};

// `?next=` is resolved here rather than with useSearchParams inside the form: a
// client hook needs a Suspense boundary, and that boundary kept "Continue with
// GitHub" out of the first paint.
interface PageProps {
  searchParams: Promise<{ next?: SearchParamValue }>;
}

const Page = async ({ searchParams }: PageProps) => {
  const { next } = await searchParams;
  const githubEnabled = Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);

  return (
    <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[350px]">
      <div className="flex flex-col text-center">
        <h1 className="text-lg font-light">Welcome back</h1>
      </div>
      <AuthForm type="login" githubEnabled={githubEnabled} nextPath={safeNextPath(next)} />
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
};

export default Page;
