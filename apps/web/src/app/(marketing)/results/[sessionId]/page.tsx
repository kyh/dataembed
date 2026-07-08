import { HydrateClient, prefetch, trpc } from "@/trpc/server";
import { ResultsView } from "./_components/results-view";

type PageProps = {
  params: Promise<{ sessionId: string }>;
};

const ResultsPage = async ({ params }: PageProps) => {
  const { sessionId } = await params;

  prefetch(trpc.search.getSession.queryOptions({ sessionId }));

  return (
    <HydrateClient>
      <ResultsView sessionId={sessionId} />
    </HydrateClient>
  );
};

export default ResultsPage;
