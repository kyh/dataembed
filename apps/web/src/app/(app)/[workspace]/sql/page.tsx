import { sqlHref } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";
import { Suspense } from "react";

import { requireMember } from "#/auth/require-member.ts";
import { HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";

import { SqlConsole, SqlConsoleSkeleton } from "./_components/sql-console.tsx";

export const metadata: Metadata = {
  title: "SQL console",
};

const SqlConsoleContent = async ({ params }: Pick<PageProps<"/[workspace]/sql">, "params">) => {
  const { workspace } = await params;
  await requireMember(workspace, sqlHref(workspace));
  prefetch(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  prefetch(orpc.savedQueries.list.queryOptions({ input: { workspace } }));

  return (
    <HydrateClient>
      <SqlConsole />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/sql">) => (
  <Suspense fallback={<SqlConsoleSkeleton />}>
    <SqlConsoleContent params={params} />
  </Suspense>
);

export default Page;
