import type { Metadata } from "next";

import { WebsetsList } from "./_components/websets-list";

export const metadata: Metadata = {
  title: "Your websets",
};

const Page = () => <WebsetsList />;

export default Page;
