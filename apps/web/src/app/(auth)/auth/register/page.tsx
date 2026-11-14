import type { Metadata } from "next";
import Link from "next/link";
import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";

import { AuthFormSlot, SwitchFormLink } from "@/app/(auth)/_components/auth-page";
import { AtRequestTime } from "@/lib/at-request-time";

export const metadata: Metadata = {
  title: "Create an account",
};

const Page = ({ searchParams }: PageProps<"/auth/register">) => (
  <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[350px]">
    <div className="flex flex-col gap-2 text-center">
      <h1 className="text-lg font-light">Create an account</h1>
      <AtRequestTime>
        {() =>
          SIGN_UP_GATE.kind === "invite-only" ? (
            <p className="text-muted-foreground text-sm">
              Invite-only for now: sign up with the address you were invited or let in with. Not in
              yet?{" "}
              <Link href="/" className="underline">
                Join the waitlist
              </Link>
              .
            </p>
          ) : null
        }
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
