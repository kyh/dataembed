import type { Metadata } from "next";
import Link from "next/link";

import { AuthForm } from "@/app/(auth)/_components/auth-form";
import type { SearchParamValue } from "@/app/(auth)/_components/next-path";
import { safeNextPath } from "@/app/(auth)/_components/next-path";

export const metadata: Metadata = {
  title: "Register",
};

interface PageProps {
  searchParams: Promise<{ next?: SearchParamValue }>;
}

const Page = async ({ searchParams }: PageProps) => {
  const { next } = await searchParams;
  const githubEnabled = Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);

  return (
    <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[350px]">
      <div className="flex flex-col text-center">
        <h1 className="text-lg font-light">Create an account</h1>
      </div>
      <AuthForm type="register" githubEnabled={githubEnabled} nextPath={safeNextPath(next)} />
      <p className="text-muted-foreground px-8 text-center text-sm">
        Already have an account?{" "}
        <Link href="/auth/login" className="underline">
          Login
        </Link>
      </p>
    </div>
  );
};

export default Page;
