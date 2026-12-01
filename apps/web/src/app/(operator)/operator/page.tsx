import { OPERATOR_PATH } from "@repo/contract/waitlist/waitlist-schema";
import { operatorStanding } from "@repo/service/auth/operators";
import type { EmailMode } from "@repo/service/auth/send-email";
import { EMAIL_MODE } from "@repo/service/auth/send-email";
import { Skeleton } from "@repo/ui/components/skeleton";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { requireUser } from "#/auth/require-user.ts";
import { HydrateClient, orpc, prefetchSettled } from "#/orpc/server.tsx";

import { VerifyEmail } from "./_components/verify-email.tsx";
import { WaitlistTable } from "./_components/waitlist-table.tsx";

export const metadata: Metadata = {
  title: "Operator",
};

const LET_IN_LEADS = {
  log: "Sign-up is invite-only. Letting someone in writes their sign-up email to the server's log: this server sends no email.",
  off: "Sign-up is invite-only. This deployment sends no email, so tell the people you let in yourself: they sign up with the address you let in.",
  resend: "Sign-up is invite-only. Letting someone in emails them a link to create their account.",
} as const satisfies Record<EmailMode["kind"], string>;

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

const OperatorContent = async () => {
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
  <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10">
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <OperatorContent />
    </Suspense>
  </div>
);

export default Page;
