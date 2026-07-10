import type { Metadata } from "next";

import { requireUser } from "@/auth/require-user";

import { WebsetsList } from "./_components/websets-list";

export const metadata: Metadata = {
  title: "Your websets",
};

const Page = async () => {
  await requireUser("/websets");
  return <WebsetsList />;
};

export default Page;
