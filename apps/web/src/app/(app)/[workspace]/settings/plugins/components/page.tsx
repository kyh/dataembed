import { pluginComponentsHref } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";

import { requireMember } from "#/auth/require-member.ts";

import { ComponentGallery } from "../_components/component-gallery.tsx";

export const metadata: Metadata = {
  title: "Components",
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/plugins/components">) => {
  const { workspace } = await params;
  await requireMember(workspace, pluginComponentsHref(workspace));

  return <ComponentGallery />;
};

export default Page;
