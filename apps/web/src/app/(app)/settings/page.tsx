import { Suspense } from "react";
import { redirect } from "next/navigation";

import { requireUser } from "@/auth/require-user";

// `/settings` opens its first section, General (the sidebar and the tabs list it first).
const Gated = async () => {
  await requireUser("/settings");
  redirect("/settings/workspace");
};

const Page = () => (
  <Suspense fallback={null}>
    <Gated />
  </Suspense>
);

export default Page;
