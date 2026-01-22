"use client";

import React, { useEffect, useMemo, useState } from "react";

import { Button } from "./button";
import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";
import { useTRPCClient } from "@/trpc/react";
import type { RouterOutputs } from "@repo/api";

type HeroView = "form" | "loading" | "results";

type PreviewResult = {
  id: string;
  title: string;
  url: string;
  verdict: "match" | "partial" | "no_match";
  summary: string;
  matchedQuery: string;
};

const ensureMultipleSubqueries = (values: string[], original: string) => {
  const nextValues = Array.from(
    new Set(values.map((value) => value.trim()).filter(Boolean)),
  );

  if (nextValues.length >= 3) {
    return nextValues;
  }

  const tokens = original
    .split(/[,;]|\band\b|\bor\b|\bvs\.?\b|\bversus\b|\s+/i)
    .map((token) => token.trim())
    .filter(Boolean);

  for (const token of tokens) {
    if (nextValues.length >= 3) break;
    if (!nextValues.includes(token)) {
      nextValues.push(token);
    }
  }

  const base = original.trim();

  if (nextValues.length === 0 && base) {
    nextValues.push(base);
  }

  const placeholderSuffixes = [" frameworks", " alternatives", " case studies"];

  for (const suffix of placeholderSuffixes) {
    if (nextValues.length >= 3 || !base) break;
    const candidate = `${base}${suffix}`.trim();
    if (!nextValues.includes(candidate)) {
      nextValues.push(candidate);
    }
  }

  return nextValues.slice(0, Math.max(3, nextValues.length));
};

const buildPreviewResults = (subqueries: string[]): PreviewResult[] => {
  if (subqueries.length === 0) {
    return [];
  }

  const templates: Omit<PreviewResult, "matchedQuery">[] = [
    {
      id: "preview-1",
      title: "Platform Atlas",
      url: "https://example.com/platform-atlas",
      verdict: "match",
      summary:
        "Comprehensive developer tooling for orchestrating autonomous agents across research workflows.",
    },
    {
      id: "preview-2",
      title: "Workflow Studio",
      url: "https://example.com/workflow-studio",
      verdict: "partial",
      summary:
        "Supports semi-automated data extraction with limited scheduling features for agents.",
    },
    {
      id: "preview-3",
      title: "Automation Blog",
      url: "https://example.com/automation-blog",
      verdict: "no_match",
      summary:
        "Thought leadership article discussing the future of knowledge work without productized tooling.",
    },
  ];

  const fallback = subqueries[0] ?? "";

  return templates.map((template, index) => ({
    ...template,
    matchedQuery: subqueries[index % subqueries.length] ?? fallback,
  }));
};

const verdictBadgeStyles: Record<PreviewResult["verdict"], string> = {
  match: "bg-emerald-500/20 text-emerald-200",
  partial: "bg-amber-500/20 text-amber-200",
  no_match: "bg-rose-500/20 text-rose-200",
};

type CreateSessionResult = RouterOutputs["search"]["createSession"];

export const Hero = () => {
  const trpcClient = useTRPCClient();
  const [view, setView] = useState<HeroView>("form");
  const [query, setQuery] = useState("Best frameworks for building AI-powered research tools");
  const [originalQuery, setOriginalQuery] = useState<string | null>(null);
  const [subqueries, setSubqueries] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (view !== "loading" || subqueries.length === 0) {
      return;
    }

    const timer = window.setTimeout(() => {
      setView("results");
    }, 1600);

    return () => {
      window.clearTimeout(timer);
    };
  }, [view, subqueries]);

  const previewResults = useMemo(
    () => buildPreviewResults(subqueries),
    [subqueries],
  );

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const trimmed = query.trim();
    if (!trimmed) {
      setError("Enter a query to begin.");
      return;
    }

    setError(null);
    setOriginalQuery(trimmed);
    setView("loading");
    setSubqueries([]);
    setIsSubmitting(true);

    try {
      const createdSession: CreateSessionResult =
        await trpcClient.search.createSession.mutate({
          originalQuery: trimmed,
        });

      const extractedQueries =
        createdSession.queries?.map((item) => item.query) ?? [];
      setSubqueries(ensureMultipleSubqueries(extractedQueries, trimmed));
    } catch (cause) {
      console.error(cause);
      setError("We couldn't split that query. Please try again.");
      setView("form");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section>
      <Wrapper variant="standard" className="relative pt-32 pb-12">
        <Cross className="-top-[0.6rem] -right-[0.65rem] z-51" />
        <Cross className="-top-[0.6rem] -left-[0.65rem] z-51" />
        <StripesBG
          variant="base"
          className="border-base-800 absolute inset-0 -mx-px mt-auto h-24 border-t p-20"
        />
        <div className="relative text-center text-balance">
          <Text
            tag="h1"
            variant="displayXL"
            className="font-display tracking-tight text-white"
          >
            Search the web like a database.
          </Text>
          <Text
            tag="p"
            variant="textBase"
            className="text-base-400 mx-auto mt-4 max-w-xl"
          >
            Query and transform scattered web information into structured
            datasets. The open source alternative to exa websets.
          </Text>
          <div className="mt-8 flex w-full flex-wrap items-center justify-center gap-2">
            <Button href="#_" isLink size="xs" variant="alternative">
              Get started
            </Button>
            <Button size="xs" variant="muted" isLink href="/docs">
              Read the docs
            </Button>
          </div>
        </div>
        <div className="relative">
          <div className="absolute inset-0 mx-auto max-w-2xl animate-pulse bg-white/30 blur"></div>
          <div className="shadow-dimensional bg-base-900 relative mx-auto mt-8 max-w-2xl rounded-lg p-4 text-white">
            {view === "form" && (
              <form className="space-y-4" onSubmit={handleSubmit}>
                <label className="flex flex-col gap-2 text-left">
                  <span className="text-sm font-medium text-base-300">
                    Paste a research question
                  </span>
                  <textarea
                    id="query"
                    name="query"
                    rows={5}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="What are the best frameworks for orchestrating AI research workflows?"
                    className="placeholder-base-500 scrollbar-hide block w-full resize-none rounded-md border border-base-700/60 bg-base-900 px-4 py-3 align-middle font-mono text-sm leading-tight text-white transition duration-300 ease-in-out focus:border-accent-500 focus:outline-none"
                  />
                </label>
                {error ? (
                  <p className="text-sm text-rose-300">{error}</p>
                ) : null}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-base-400">
                    We will split this into multiple focused web searches.
                  </p>
                  <Button
                    size="xs"
                    variant="muted"
                    className="min-w-32"
                    type="submit"
                    disabled={isSubmitting}
                  >
                    {isSubmitting ? "Splitting query..." : "Generate webset"}
                  </Button>
                </div>
              </form>
            )}

            {view === "loading" && (
              <div className="space-y-4">
                <div>
                  <p className="text-sm font-medium text-base-200">
                    Splitting query into subsearches
                  </p>
                  <p className="text-xs text-base-400">
                    {originalQuery ?? query}
                  </p>
                </div>
                <div className="space-y-2 rounded-md border border-base-800/60 bg-base-900/60 p-3">
                  {subqueries.length === 0 ? (
                    <>
                      <div className="h-3 w-full animate-pulse rounded bg-base-800"></div>
                      <div className="h-3 w-11/12 animate-pulse rounded bg-base-800"></div>
                      <div className="h-3 w-8/12 animate-pulse rounded bg-base-800"></div>
                    </>
                  ) : (
                    <ul className="space-y-2">
                      {subqueries.map((item, index) => (
                        <li
                          key={`${item}-${index}`}
                          className="flex items-center justify-between gap-4 rounded border border-base-800/80 bg-base-950/40 px-3 py-2 text-sm"
                        >
                          <span className="truncate text-base-200">{item}</span>
                          <span className="text-xs text-base-500">#{index + 1}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <p className="text-xs text-base-500">
                  Preparing result grid…
                </p>
              </div>
            )}

            {view === "results" && (
              <div className="space-y-4">
                <div>
                  <p className="text-sm font-medium text-base-200">
                    Mock results for
                    <span className="text-white"> {originalQuery}</span>
                  </p>
                  <p className="text-xs text-base-500">
                    Preview of how matches appear in the spreadsheet.
                  </p>
                </div>
                <div className="space-y-2">
                  {previewResults.map((result) => (
                    <div
                      key={result.id}
                      className="space-y-2 rounded-lg border border-base-800/80 bg-base-950/40 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-1">
                          <p className="text-sm font-semibold text-white">
                            {result.title}
                          </p>
                          <a
                            href={result.url}
                            className="text-xs text-accent-300 hover:text-accent-200"
                          >
                            {result.url}
                          </a>
                        </div>
                        <span
                          className={`${verdictBadgeStyles[result.verdict]} rounded-full px-3 py-1 text-xs font-medium`}
                        >
                          {result.verdict === "match"
                            ? "Match"
                            : result.verdict === "partial"
                              ? "Partial match"
                              : "No match"}
                        </span>
                      </div>
                      <p className="text-xs text-base-400">
                        Matched query: <span className="text-base-200">{result.matchedQuery}</span>
                      </p>
                      <p className="text-xs text-base-500">{result.summary}</p>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-3">
                  <Button size="xs" variant="muted" onClick={() => setView("form")}>
                    Try another query
                  </Button>
                  <p className="text-[11px] text-base-500">
                    Data shown for demo purposes.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </Wrapper>
    </section>
  );
};
