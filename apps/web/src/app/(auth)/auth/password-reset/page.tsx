import type { Metadata } from "next";
import Link from "next/link";

import { RequestPasswordResetForm } from "@/app/(auth)/_components/auth-form";
import { AuthHeading } from "@/app/(auth)/_components/auth-heading";

export const metadata: Metadata = {
  title: "Reset Password",
};

const Page = () => (
  <div className="flex flex-col gap-8">
    <AuthHeading lead="Reset your password." rest="We'll email you a link." />
    <RequestPasswordResetForm />
    <p className="text-muted-foreground text-sm">
      Back to{" "}
      <Link href="/auth/login" className="text-foreground hover:text-muted-foreground duration-200">
        sign in
      </Link>
    </p>
  </div>
);

export default Page;
