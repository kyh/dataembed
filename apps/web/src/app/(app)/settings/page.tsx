import { Suspense } from "react";
import { redirect } from "next/navigation";

import { requireUser } from "@/auth/require-user";

// `/settings` opens its first section.
const Gated = async () => {
  await requireUser("/settings");
  redirect("/settings/data-sources");
};

const Page = () => (
  <Suspense fallback={null}>
    <Gated />
  </Suspense>
);

export default Page;
