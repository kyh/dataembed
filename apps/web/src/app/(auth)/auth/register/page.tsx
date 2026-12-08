import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";

import { AuthHeading } from "#/app/(auth)/_components/auth-heading.tsx";
import { ServerAuthForm, SwitchFormLink } from "#/app/(auth)/_components/auth-page.tsx";
import { AtRequestTime } from "#/lib/at-request-time.tsx";

export const metadata: Metadata = {
  title: "Create an account",
};

const InviteOnlyNotice = ({ className }: { className?: string }) => (
  <p className={cn("text-muted-foreground text-sm", className)}>
    Invite-only for now: sign up with the address you were invited or let in with. Not in yet?{" "}
    <Link href="/" className="text-foreground hover:text-muted-foreground duration-200">
      Join the waitlist
    </Link>
    .
  </p>
);

const NOTICE_SHELL = <InviteOnlyNotice className="invisible" />;

const Page = ({ searchParams }: PageProps<"/auth/register">) => (
  <div className="flex flex-col gap-8">
    <div className="flex flex-col gap-6">
      <AuthHeading lead="Create an account." rest="Live dashboards on your own Postgres." />
      <AtRequestTime fallback={NOTICE_SHELL}>
        {() => (SIGN_UP_GATE.kind === "invite-only" ? <InviteOnlyNotice /> : null)}
      </AtRequestTime>
    </div>
    <ServerAuthForm type="register" searchParams={searchParams} />
    <p className="text-muted-foreground text-sm">
      Already have an account?{" "}
      <SwitchFormLink page="/auth/login" label="Sign in" searchParams={searchParams} />
    </p>
  </div>
);

export default Page;
