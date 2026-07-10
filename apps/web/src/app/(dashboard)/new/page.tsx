import type { Metadata } from "next";

import { NewWebsetForm } from "./_components/new-webset-form";

export const metadata: Metadata = {
  title: "New webset",
};

const Page = () => <NewWebsetForm />;

export default Page;
