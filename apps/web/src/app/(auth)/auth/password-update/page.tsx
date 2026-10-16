import type { Metadata } from "next";
import { Suspense } from "react";

import { UpdatePasswordForm } from "@/app/(auth)/_components/auth-form";
import type { SearchParamValue } from "@/app/(auth)/_components/next-path";
import { firstSearchParam } from "@/app/(auth)/_components/next-path";

export const metadata: Metadata = {
  title: "Update Password",
};

interface PageProps {
  searchParams: Promise<{ token?: SearchParamValue }>;
}

// The reset token is URL data, so the form streams in behind Suspense.
const Form = async ({ searchParams }: PageProps) => {
  const { token: rawToken } = await searchParams;
  return <UpdatePasswordForm token={firstSearchParam(rawToken)} />;
};

const Page = ({ searchParams }: PageProps) => (
  <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[350px]">
    <div className="flex flex-col gap-2 text-center">
      <h1 className="text-lg font-light">Update your Password</h1>
    </div>
    <Suspense fallback={<div className="min-h-32" />}>
      <Form searchParams={searchParams} />
    </Suspense>
  </div>
);

export default Page;
