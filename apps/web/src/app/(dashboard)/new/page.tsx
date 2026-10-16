import type { Metadata } from "next";
import { Suspense } from "react";

import { requireUser } from "@/auth/require-user";

import { NewWebsetForm } from "./_components/new-webset-form";

export const metadata: Metadata = {
  title: "New webset",
};

// The gate reads the session, so it streams in behind Suspense: the layout's
// header is the prerendered shell, and a signed-out visitor is still sent to
// login before any of the page renders.
const Gated = async () => {
  await requireUser("/new");
  return <NewWebsetForm />;
};

const Page = () => (
  <Suspense fallback={null}>
    <Gated />
  </Suspense>
);

export default Page;
