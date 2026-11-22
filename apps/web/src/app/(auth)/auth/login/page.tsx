import type { Metadata } from "next";

import { ServerAuthForm, SwitchFormLink } from "@/app/(auth)/_components/auth-page";

export const metadata: Metadata = {
  title: "Sign in",
};

const Page = ({ searchParams }: PageProps<"/auth/login">) => (
  <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[350px]">
    <div className="flex flex-col text-center">
      <h1 className="text-lg font-light">Welcome back</h1>
    </div>
    <ServerAuthForm type="login" searchParams={searchParams} />
    <p className="text-muted-foreground px-8 text-center text-sm">
      Don&apos;t have an account?{" "}
      <SwitchFormLink page="/auth/register" label="Create an account" searchParams={searchParams} />
    </p>
  </div>
);

export default Page;
