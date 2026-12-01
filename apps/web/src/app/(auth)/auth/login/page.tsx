import type { Metadata } from "next";

import { AuthHeading } from "#/app/(auth)/_components/auth-heading.tsx";
import { ServerAuthForm, SwitchFormLink } from "#/app/(auth)/_components/auth-page.tsx";

export const metadata: Metadata = {
  title: "Sign in",
};

const Page = ({ searchParams }: PageProps<"/auth/login">) => (
  <div className="flex flex-col gap-8">
    <AuthHeading lead="Sign in." rest="Your records are where you left them." />
    <ServerAuthForm type="login" searchParams={searchParams} />
    <p className="text-muted-foreground text-sm">
      Don&apos;t have an account?{" "}
      <SwitchFormLink page="/auth/register" label="Create an account" searchParams={searchParams} />
    </p>
  </div>
);

export default Page;
