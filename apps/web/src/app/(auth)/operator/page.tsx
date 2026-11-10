import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { operatorStanding } from "@repo/service/auth/operators";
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

// Anyone but an operator gets a 404, and nothing before it: the page doesn't say the deployment
// has a waitlist.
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
        <p className="text-muted-foreground text-sm">
          Sign-up is invite-only. Letting someone in emails them a link to create their account.
        </p>
      </div>
      {standing === "operator" ? (
        <HydrateClient>
          <WaitlistTable />
        </HydrateClient>
      ) : (
        <VerifyEmail email={user.email} />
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
