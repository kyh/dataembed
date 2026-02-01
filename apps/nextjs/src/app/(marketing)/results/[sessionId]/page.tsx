"use client";

import { use, useState } from "react";
import Link from "next/link";

import { Button } from "@/app/(marketing)/_components/button";
import { Cross } from "@/app/(marketing)/_components/cross";
import { StripesBG } from "@/app/(marketing)/_components/stripes-bg";
import { Text } from "@/app/(marketing)/_components/text";
import { Wrapper } from "@/app/(marketing)/_components/wrapper";
import { useTRPCClient } from "@/trpc/react";

type PageProps = {
  params: Promise<{ sessionId: string }>;
};

const ResultsPage = ({ params }: PageProps) => {
  const { sessionId } = use(params);
  const trpcClient = useTRPCClient();
  const [session, setSession] = useState<{
    originalQuery: string;
    criteria: {
      id: string;
      label: string;
    }[];
    results: {
      id: string;
      url: string;
      title: string | null;
    }[];
  } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Fetch session data on mount
  useState(() => {
    const fetchSession = async () => {
      try {
        const data = await trpcClient.search.getSession.query({ sessionId });
        const allResults = data.session.queries.flatMap((q) =>
          q.results.map((r) => ({
            id: r.id,
            url: r.url,
            title: r.title,
          })),
        );
        setSession({
          originalQuery: data.session.originalQuery,
          criteria: data.session.criteria.map((c) => ({
            id: c.id,
            label: c.label,
          })),
          results: allResults,
        });
      } catch (e) {
        console.error(e);
        setError("Failed to load session");
      } finally {
        setIsLoading(false);
      }
    };
    void fetchSession();
  });

  if (isLoading) {
    return (
      <section className="min-h-screen">
        <Wrapper variant="standard" className="relative pt-24 pb-12">
          <Cross className="-top-[0.6rem] -right-[0.65rem] z-51" />
          <Cross className="-top-[0.6rem] -left-[0.65rem] z-51" />
          <StripesBG
            variant="base"
            className="border-base-800 absolute inset-0 -mx-px mt-auto h-24 border-t p-20"
          />
          <div className="relative flex min-h-[60vh] items-center justify-center">
            <div className="text-center">
              <div className="border-base-600 mx-auto mb-4 size-8 animate-spin rounded-full border-2 border-t-white" />
              <p className="text-base-400 text-sm">Loading results...</p>
            </div>
          </div>
        </Wrapper>
      </section>
    );
  }

  if (error || !session) {
    return (
      <section className="min-h-screen">
        <Wrapper variant="standard" className="relative pt-24 pb-12">
          <Cross className="-top-[0.6rem] -right-[0.65rem] z-51" />
          <Cross className="-top-[0.6rem] -left-[0.65rem] z-51" />
          <StripesBG
            variant="base"
            className="border-base-800 absolute inset-0 -mx-px mt-auto h-24 border-t p-20"
          />
          <div className="relative flex min-h-[60vh] items-center justify-center">
            <div className="text-center">
              <p className="mb-4 text-sm text-rose-300">
                {error ?? "Session not found"}
              </p>
              <Button href="/" isLink size="xs" variant="muted">
                Back to search
              </Button>
            </div>
          </div>
        </Wrapper>
      </section>
    );
  }

  return (
    <section className="min-h-screen">
      <Wrapper variant="standard" className="relative pt-24 pb-12">
        <Cross className="-top-[0.6rem] -right-[0.65rem] z-51" />
        <Cross className="-top-[0.6rem] -left-[0.65rem] z-51" />
        <StripesBG
          variant="base"
          className="border-base-800 absolute inset-0 -mx-px mt-auto h-24 border-t p-20"
        />
        <div className="relative">
          <div className="mb-6 flex items-center justify-between">
            <Link
              href={`/preview/${sessionId}`}
              className="text-base-400 flex items-center gap-2 text-sm transition-colors hover:text-white"
            >
              <svg
                className="size-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M10 19l-7-7m0 0l7-7m-7 7h18"
                />
              </svg>
              Back to preview
            </Link>
            <p className="text-base-500 text-xs">Results</p>
          </div>

          <div className="mx-auto max-w-2xl text-center">
            <Text
              tag="h1"
              variant="displayMD"
              className="font-display tracking-tight text-white"
            >
              Results
            </Text>
            <Text
              tag="p"
              variant="textBase"
              className="text-base-400 mx-auto mt-4 max-w-xl"
            >
              {session.originalQuery}
            </Text>

            <div className="border-base-800 bg-base-900/80 mt-8 rounded-lg border p-8">
              <div className="mb-4 text-6xl">
                <span role="img" aria-label="construction">
                  {"\ud83d\udea7"}
                </span>
              </div>
              <Text tag="h2" variant="textLG" className="text-white">
                Results table coming soon
              </Text>
              <Text tag="p" variant="textSM" className="text-base-400 mt-2">
                We're working on displaying your structured results here.
              </Text>
              <div className="mt-6 space-y-2 text-left">
                <p className="text-base-500 text-xs">Session ID</p>
                <code className="bg-base-950 text-base-300 block overflow-x-auto rounded px-3 py-2 text-xs">
                  {sessionId}
                </code>
              </div>
              <div className="mt-6 space-y-2 text-left">
                <p className="text-base-500 text-xs">
                  Criteria ({session.criteria.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {session.criteria.map((c) => (
                    <span
                      key={c.id}
                      className="bg-base-800 text-base-300 rounded-full px-2 py-1 text-xs"
                    >
                      {c.label}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-8">
              <Button href="/" isLink size="xs" variant="muted">
                Start new search
              </Button>
            </div>
          </div>
        </div>
      </Wrapper>
    </section>
  );
};

export default ResultsPage;
