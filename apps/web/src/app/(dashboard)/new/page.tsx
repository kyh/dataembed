import type { Metadata } from "next";

import { requireUser } from "@/auth/require-user";

import { NewWebsetForm } from "./_components/new-webset-form";

export const metadata: Metadata = {
  title: "New webset",
};

const Page = async () => {
  await requireUser("/new");
  return <NewWebsetForm />;
};

export default Page;
