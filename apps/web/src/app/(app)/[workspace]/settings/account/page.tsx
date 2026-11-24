import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";

import { requireMember } from "@/auth/require-member";
import { requireUser } from "@/auth/require-user";

import { AccountSettings } from "./_components/account-settings";

export const metadata: Metadata = {
  title: "Account",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/account">) => {
  const { workspace } = await params;
  const next = settingsHref(workspace, "account");
  await requireMember(workspace, next);
  const { user } = await requireUser({ next });

  return <AccountSettings email={user.email} name={user.name} />;
};

export default Page;
