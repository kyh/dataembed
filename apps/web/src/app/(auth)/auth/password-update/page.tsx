import type { Metadata } from "next";
import { Suspense } from "react";

import { UpdatePasswordForm } from "@/app/(auth)/_components/auth-form";
import { UpdatePasswordFormSkeleton } from "@/app/(auth)/_components/auth-form-skeleton";
import { firstSearchParam } from "@/auth/next-path";

export const metadata: Metadata = {
  title: "Update Password",
};

// The reset token is URL data, so the form streams in behind Suspense.
const Form = async ({ searchParams }: Pick<PageProps<"/auth/password-update">, "searchParams">) => {
  const { token: rawToken } = await searchParams;
  return <UpdatePasswordForm token={firstSearchParam(rawToken)} />;
};

const Page = ({ searchParams }: PageProps<"/auth/password-update">) => (
  <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[350px]">
    <div className="flex flex-col gap-2 text-center">
      <h1 className="text-lg font-light">Update your Password</h1>
    </div>
    <Suspense fallback={<UpdatePasswordFormSkeleton />}>
      <Form searchParams={searchParams} />
    </Suspense>
  </div>
);

export default Page;
