import type { Metadata } from "next";

import { AuthFormSlot, SwitchFormLink } from "@/app/(auth)/_components/auth-page";
import type { PageSearchParams } from "@/app/(auth)/_components/next-path";

export const metadata: Metadata = {
  title: "Register",
};

const Page = ({ searchParams }: { searchParams: Promise<PageSearchParams> }) => (
  <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[350px]">
    <div className="flex flex-col text-center">
      <h1 className="text-lg font-light">Create an account</h1>
    </div>
    <AuthFormSlot type="register" searchParams={searchParams} />
    <p className="text-muted-foreground px-8 text-center text-sm">
      Already have an account?{" "}
      <SwitchFormLink page="/auth/login" label="Login" searchParams={searchParams} />
    </p>
  </div>
);

export default Page;
