import type { Metadata } from "next";
import { Suspense } from "react";

import { UpdatePasswordForm } from "@/app/(auth)/_components/auth-form";
import { UpdatePasswordFormSkeleton } from "@/app/(auth)/_components/auth-form-skeleton";
import { AuthHeading } from "@/app/(auth)/_components/auth-heading";
import { firstSearchParam } from "@/auth/next-path";

export const metadata: Metadata = {
  title: "Update Password",
};

const Form = async ({ searchParams }: Pick<PageProps<"/auth/password-update">, "searchParams">) => {
  const { token: rawToken } = await searchParams;

  return <UpdatePasswordForm token={firstSearchParam(rawToken)} />;
};

const Page = ({ searchParams }: PageProps<"/auth/password-update">) => (
  <div className="flex flex-col gap-8">
    <AuthHeading lead="Choose a new password." rest="Then sign in with it." />
    <Suspense fallback={<UpdatePasswordFormSkeleton />}>
      <Form searchParams={searchParams} />
    </Suspense>
  </div>
);

export default Page;
