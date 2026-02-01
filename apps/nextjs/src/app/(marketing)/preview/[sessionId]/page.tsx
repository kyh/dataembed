"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Button } from "@/app/(marketing)/_components/button";
import { Cross } from "@/app/(marketing)/_components/cross";
import { StripesBG } from "@/app/(marketing)/_components/stripes-bg";
import { Wrapper } from "@/app/(marketing)/_components/wrapper";
import { useTRPCClient } from "@/trpc/react";
import { CriteriaPanel } from "./_components/criteria-panel";
import { PreviewTable } from "./_components/preview-table";

type PreviewResult = {
  id: string;
  values: Record<string, string>;
};

type PageProps = {
  params: Promise<{ sessionId: string }>;
};

const PreviewPage = ({ params }: PageProps) => {
  const { sessionId } = use(params);
  const router = useRouter();
  const trpcClient = useTRPCClient();
  const [results, setResults] = useState<PreviewResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [session, setSession] = useState<{
    originalQuery: string;
    criteria: {
      id: string;
      label: string;
      description: string | null;
      metadata: Record<string, unknown>;
    }[];
  } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Fetch session data on mount
  useState(() => {
    const fetchSession = async () => {
      try {
        const data = await trpcClient.search.getSession.query({ sessionId });
        setSession({
          originalQuery: data.session.originalQuery,
          criteria: data.session.criteria.map((c) => ({
            id: c.id,
            label: c.label,
            description: c.description,
            metadata: c.metadata,
          })),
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

  const handleStartSearch = async () => {
    if (!session) return;

    setIsSearching(true);
    setResults([]);

    try {
      const response = await fetch("/api/generate-results", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          query: session.originalQuery,
          criteria: session.criteria.map((c) => c.label),
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to generate results");
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error("No response body");
      }

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (line.startsWith("data: ")) {
            const jsonStr = line.slice(6);
            if (jsonStr === "[DONE]") continue;
            try {
              const parsed = JSON.parse(jsonStr) as PreviewResult;
              setResults((prev) => [...prev, parsed]);
            } catch {
              // Skip invalid JSON
            }
          }
        }
      }

      // Navigate to results page after completion
      router.push(`/results/${sessionId}`);
    } catch (e) {
      console.error(e);
      setError("Failed to generate results");
    } finally {
      setIsSearching(false);
    }
  };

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
              <p className="text-base-400 text-sm">Loading session...</p>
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
              href="/"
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
              Back to search
            </Link>
            <p className="text-base-500 text-xs">Preview</p>
          </div>

          <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
            <PreviewTable
              criteria={session.criteria}
              results={results}
              isLoading={isSearching && results.length === 0}
            />
            <CriteriaPanel
              originalQuery={session.originalQuery}
              criteria={session.criteria}
              onStartSearch={handleStartSearch}
              isSearching={isSearching}
            />
          </div>
        </div>
      </Wrapper>
    </section>
  );
};

export default PreviewPage;
