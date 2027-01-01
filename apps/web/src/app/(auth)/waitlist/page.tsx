import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AuthHeading } from "#/app/(auth)/_components/auth-heading.tsx";
import { authPageHref } from "#/auth/next-path.ts";
import { WaitlistForm } from "#/components/waitlist/waitlist-form.tsx";
import { AtRequestTime } from "#/lib/at-request-time.tsx";

export const metadata: Metadata = {
  description: "Dataembed is invite-only for now. Leave your email and we'll write once you're in.",
  title: "Join the waitlist",
};

const LINK = "text-foreground hover:text-muted-foreground duration-200";

const Waitlist = () => (
  <div className="flex flex-col gap-8">
    <div className="flex flex-col gap-6">
      <AuthHeading lead="Join the waitlist." rest="Make it yours." />
      <p className="text-muted-foreground text-sm">
        Dataembed is invite-only for now. Leave your email and we&apos;ll write once you&apos;re in.
      </p>
    </div>
    <WaitlistForm />
    <div className="text-muted-foreground flex flex-col gap-2 text-sm">
      <p>
        Invited, or let in?{" "}
        <Link href="/auth/register" className={LINK}>
          Create your account
        </Link>
      </p>
      <p>
        Have an account?{" "}
        <Link href={authPageHref("/auth/login", "/")} className={LINK}>
          Sign in to download
        </Link>
      </p>
    </div>
  </div>
);

const SHELL = (
  <div className="invisible">
    <Waitlist />
  </div>
);

const Page = () => (
  <AtRequestTime fallback={SHELL}>
    {() => (SIGN_UP_GATE.kind === "invite-only" ? <Waitlist /> : redirect("/auth/register"))}
  </AtRequestTime>
);

export default Page;
