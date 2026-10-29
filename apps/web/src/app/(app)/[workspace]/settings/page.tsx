import { Suspense } from "react";
import { redirect } from "next/navigation";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";

interface PageProps {
  params: Promise<{ workspace: string }>;
}

// `/<workspace>/settings` opens its first section, General (the sidebar and the tabs list it
// first).
const Gated = async ({ params }: PageProps) => {
  const { workspace } = await params;
  await requireMember(workspace, settingsHref(workspace));
  redirect(settingsHref(workspace, "workspace"));
};

const Page = ({ params }: PageProps) => (
  <Suspense fallback={null}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
