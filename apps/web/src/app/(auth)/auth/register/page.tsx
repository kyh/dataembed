import type { Metadata } from "next";
import Link from "next/link";
import { cn } from "cn";
import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";

import { AuthFormSlot, SwitchFormLink } from "@/app/(auth)/_components/auth-page";
import { AtRequestTime } from "@/lib/at-request-time";

export const metadata: Metadata = {
  title: "Create an account",
};

const InviteOnlyNotice = ({ className }: { className?: string }) => (
  <p className={cn("text-muted-foreground text-sm", className)}>
    Invite-only for now: sign up with the address you were invited or let in with. Not in yet?{" "}
    <Link href="/" className="underline">
      Join the waitlist
    </Link>
    .
  </p>
);

// Every Vercel deployment is invite-only (signUpGateOf), so the shell keeps the notice's place,
// unseen, and only an open server's form moves up.
const NOTICE_SHELL = <InviteOnlyNotice className="invisible" />;

const Page = ({ searchParams }: PageProps<"/auth/register">) => (
  <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[350px]">
    <div className="flex flex-col gap-2 text-center">
      <h1 className="text-lg font-light">Create an account</h1>
      <AtRequestTime fallback={NOTICE_SHELL}>
        {() => (SIGN_UP_GATE.kind === "invite-only" ? <InviteOnlyNotice /> : null)}
      </AtRequestTime>
    </div>
    <AuthFormSlot type="register" searchParams={searchParams} />
    <p className="text-muted-foreground px-8 text-center text-sm">
      Already have an account?{" "}
      <SwitchFormLink page="/auth/login" label="Sign in" searchParams={searchParams} />
    </p>
  </div>
);

export default Page;
