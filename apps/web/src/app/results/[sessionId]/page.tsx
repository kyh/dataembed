import { HydrateClient, orpc, prefetch } from "@/orpc/server";
import { ResultsView } from "./_components/results-view";

interface PageProps {
  params: Promise<{ sessionId: string }>;
}

const ResultsPage = async ({ params }: PageProps) => {
  const { sessionId } = await params;

  prefetch(orpc.search.getSession.queryOptions({ input: { sessionId } }));

  return (
    <HydrateClient>
      <ResultsView sessionId={sessionId} />
    </HydrateClient>
  );
};

export default ResultsPage;
