import type { Metadata } from "next";
import { Suspense } from "react";

import { requireUser } from "@/auth/require-user";

import { WebsetsList } from "./_components/websets-list";

export const metadata: Metadata = {
  title: "Your websets",
};

// The gate reads the session, so it streams in behind Suspense: the layout's
// header is the prerendered shell, and a signed-out visitor is still sent to
// login before any of the page renders.
const Gated = async () => {
  await requireUser("/websets");
  return <WebsetsList />;
};

const Page = () => (
  <Suspense fallback={null}>
    <Gated />
  </Suspense>
);

export default Page;
