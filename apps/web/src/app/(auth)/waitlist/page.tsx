import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AuthHeading } from "#/app/(auth)/_components/auth-heading.tsx";
import { WaitlistForm } from "#/components/waitlist/waitlist-form.tsx";
import { AtRequestTime } from "#/lib/at-request-time.tsx";

export const metadata: Metadata = {
  description: "Dataembed is invite-only for now. Leave your email and we'll write once you're in.",
  title: "Join the waitlist",
};

const Waitlist = () => (
  <div className="flex flex-col gap-8">
    <div className="flex flex-col gap-6">
      <AuthHeading lead="Join the waitlist." rest="Make it yours." />
      <p className="text-muted-foreground text-sm">
        Dataembed is invite-only for now. Leave your email and we&apos;ll write once you&apos;re in.
      </p>
    </div>
    <WaitlistForm />
    <p className="text-muted-foreground text-sm">
      Invited, or let in already?{" "}
      <Link
        href="/auth/register"
        className="text-foreground hover:text-muted-foreground duration-200"
      >
        Create your account
      </Link>
    </p>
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
