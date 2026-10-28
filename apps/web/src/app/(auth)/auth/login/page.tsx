import type { Metadata } from "next";
import Link from "next/link";

import { AuthFormSlot, SwitchFormLink } from "@/app/(auth)/_components/auth-page";
import type { PageSearchParams } from "@/app/(auth)/_components/next-path";

export const metadata: Metadata = {
  title: "Login",
};

const Page = ({ searchParams }: { searchParams: Promise<PageSearchParams> }) => (
  <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[350px]">
    <div className="flex flex-col text-center">
      <h1 className="text-lg font-light">Welcome back</h1>
    </div>
    <AuthFormSlot type="login" searchParams={searchParams} />
    <p className="text-muted-foreground px-8 text-center text-sm">
      <Link href="/auth/password-reset" className="underline">
        Forgot password?
      </Link>
    </p>
    <p className="text-muted-foreground px-8 text-center text-sm">
      Don&apos;t have an account?{" "}
      <SwitchFormLink page="/auth/register" label="Register" searchParams={searchParams} />
    </p>
  </div>
);

export default Page;
