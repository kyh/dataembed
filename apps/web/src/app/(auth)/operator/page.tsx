import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { operatorStanding } from "@repo/service/auth/operators";
import type { EmailMode } from "@repo/service/auth/send-email";
import { EMAIL_MODE } from "@repo/service/auth/send-email";
import { Skeleton } from "@repo/ui/components/skeleton";
import { OPERATOR_PATH } from "@repo/contract/waitlist/waitlist-schema";

import { requireUser } from "@/auth/require-user";
import { HydrateClient, orpc, prefetchSettled } from "@/orpc/server";

import { VerifyEmail } from "./_components/verify-email";
import { WaitlistTable } from "./_components/waitlist-table";

// Named for no waitlist: the title goes out before the page knows who asks.
export const metadata: Metadata = {
  title: "Operator",
};

/** What letting someone in does, as far as this deployment sends email. */
const LET_IN_LEADS = {
  log: "Sign-up is invite-only. Letting someone in writes their sign-up email to the server's log: this server sends no email.",
  off: "Sign-up is invite-only. This deployment sends no email, so tell the people you let in yourself: they sign up with the address you let in.",
  resend: "Sign-up is invite-only. Letting someone in emails them a link to create their account.",
} as const satisfies Record<EmailMode["kind"], string>;

/** An operator not verified yet: the link that verifies them, unless no email can carry it. */
const Unverified = ({ email, mode }: { email: string; mode: EmailMode["kind"] }) => {
  if (mode !== "off") {
    return <VerifyEmail email={email} />;
  }
  return (
    <p className="text-muted-foreground text-sm">
      This deployment sends no email, so {email} can&apos;t be verified here: set RESEND_API_KEY and
      EMAIL_FROM, then redeploy.
    </p>
  );
};

// Anyone but an operator gets a 404, and nothing before it: the page doesn't say the deployment
// has a waitlist. The email mode is read here, at request time, never in the prerendered shell.
const Gated = async () => {
  const { user } = await requireUser({ next: OPERATOR_PATH });
  const standing = operatorStanding(user);
  if (standing === "unlisted") {
    notFound();
  }
  if (standing === "operator") {
    await prefetchSettled(orpc.waitlist.list.queryOptions({ input: {} }));
  }
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-lg font-light">Waitlist</h1>
        <p className="text-muted-foreground text-sm">{LET_IN_LEADS[EMAIL_MODE.kind]}</p>
      </div>
      {standing === "operator" ? (
        <HydrateClient>
          <WaitlistTable />
        </HydrateClient>
      ) : (
        <Unverified email={user.email} mode={EMAIL_MODE.kind} />
      )}
    </>
  );
};

const Page = () => (
  <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-10 lg:px-0">
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <Gated />
    </Suspense>
  </div>
);

export default Page;
