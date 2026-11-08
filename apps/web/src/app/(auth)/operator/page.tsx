import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { operatorStanding } from "@repo/service/auth/operators";
import { Skeleton } from "@repo/ui/components/skeleton";
import { OPERATOR_PATH } from "@repo/contract/waitlist/waitlist-schema";

import { requireUser } from "@/auth/require-user";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

import { VerifyEmail } from "./_components/verify-email";
import { WaitlistTable } from "./_components/waitlist-table";

export const metadata: Metadata = {
  title: "Waitlist",
};

// Anyone but an operator gets a 404: the page doesn't say the deployment has one.
const Gated = async () => {
  const { user } = await requireUser(OPERATOR_PATH);
  const standing = operatorStanding(user);
  if (standing === "unlisted") {
    notFound();
  }
  if (standing === "unverified") {
    return <VerifyEmail email={user.email} />;
  }
  prefetch(orpc.waitlist.list.queryOptions({ input: {} }));
  return (
    <HydrateClient>
      <WaitlistTable />
    </HydrateClient>
  );
};

const Page = () => (
  <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-10 lg:px-0">
    <div className="flex flex-col gap-2">
      <h1 className="text-lg font-light">Waitlist</h1>
      <p className="text-muted-foreground text-sm">
        Sign-up is invite-only. Letting someone in emails them a link to create their account.
      </p>
    </div>
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <Gated />
    </Suspense>
  </div>
);

export default Page;
