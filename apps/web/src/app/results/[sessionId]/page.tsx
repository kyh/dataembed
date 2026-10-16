import { Suspense } from "react";
import { connection } from "next/server";
import { Spinner } from "@repo/ui/components/spinner";

import { HydrateClient, orpc, prefetch } from "@/orpc/server";
import { ResultsView } from "./_components/results-view";

interface PageProps {
  params: Promise<{ sessionId: string }>;
}

// `sessionId` is URL data and the webset is per-viewer, so both resolve behind
// Suspense; the layout's header and this spinner are the prerendered shell.
const Results = async ({ params }: PageProps) => {
  const { sessionId } = await params;
  // Per-request from here on: the prefetch reads the viewer's session, and
  // dehydrate stamps Date.now().
  await connection();

  prefetch(orpc.search.getSession.queryOptions({ input: { sessionId } }));

  return (
    <HydrateClient>
      <ResultsView sessionId={sessionId} />
    </HydrateClient>
  );
};

const ResultsPage = ({ params }: PageProps) => (
  <Suspense
    fallback={
      <div className="flex min-h-[60dvh] items-center justify-center">
        <Spinner />
      </div>
    }
  >
    <Results params={params} />
  </Suspense>
);

export default ResultsPage;
