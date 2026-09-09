import type { Metadata } from "next";

import { UpdatePasswordForm } from "@/app/(auth)/_components/auth-form";
import type { SearchParamValue } from "@/app/(auth)/_components/next-path";
import { firstSearchParam } from "@/app/(auth)/_components/next-path";

export const metadata: Metadata = {
  title: "Update Password",
};

interface PageProps {
  searchParams: Promise<{ token?: SearchParamValue }>;
}

const Page = async ({ searchParams }: PageProps) => {
  const { token: rawToken } = await searchParams;
  const token = firstSearchParam(rawToken);

  return (
    <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[350px]">
      <div className="flex flex-col gap-2 text-center">
        <h1 className="text-lg font-light">Update your Password</h1>
      </div>
      <UpdatePasswordForm token={token} />
    </div>
  );
};

export default Page;
