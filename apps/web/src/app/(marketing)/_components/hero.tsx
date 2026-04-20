"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";

import type { Category } from "./category-chips";
import Link from "next/link";
import { Button } from "@repo/ui/components/button";

import { useTRPCClient } from "@/trpc/react";
import { CategoryChips } from "./category-chips";
import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

export const Hero = () => {
  const router = useRouter();
  const trpcClient = useTRPCClient();
  const [query, setQuery] = useState("Best frameworks for building AI-powered research tools");
  const [category, setCategory] = useState<Category>("articles");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const trimmed = query.trim();
    if (!trimmed) {
      setError("Enter a query to begin.");
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      const createdSession = await trpcClient.search.createSession.mutate({
        originalQuery: trimmed,
        category,
      });

      router.push(`/preview/${createdSession.session.id}`);
    } catch (cause) {
      console.error(cause);
      setError("We couldn't process that query. Please try again.");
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
          <Text tag="h1" variant="displayXL" className="font-display tracking-tight text-white">
            Search the web like a database.
          </Text>
          <Text tag="p" variant="textBase" className="text-base-400 mx-auto mt-4 max-w-xl">
            Query and transform scattered web information into structured datasets. The open source
            alternative to exa websets.
          </Text>
          <div className="mt-8 flex w-full flex-wrap items-center justify-center gap-2">
            <Button
              size="xs"
              variant="alternative"
              render={<Link href="#_" />}
              nativeButton={false}
            >
              Get started
            </Button>
            <Button
              size="xs"
              variant="muted"
              render={<Link href="/docs" />}
              nativeButton={false}
            >
              Read the docs
            </Button>
          </div>
        </div>
        <div className="relative">
          <div className="absolute inset-0 mx-auto max-w-2xl animate-pulse bg-white/30 blur"></div>
          <div className="shadow-dimensional bg-base-900 relative mx-auto mt-8 max-w-2xl rounded-lg p-4 text-white">
            <form className="space-y-4" onSubmit={handleSubmit}>
              <div className="space-y-3">
                <label className="text-base-300 block text-left text-sm font-medium">
                  What are you looking for?
                </label>
                <CategoryChips value={category} onChange={setCategory} />
              </div>
              <label className="flex flex-col gap-2 text-left">
                <span className="text-base-300 text-sm font-medium">Describe your search</span>
                <textarea
                  id="query"
                  name="query"
                  rows={4}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="What are the best frameworks for orchestrating AI research workflows?"
                  className="placeholder-base-500 scrollbar-hide border-base-700/60 bg-base-900 focus:border-accent-500 block w-full resize-none rounded-md border px-4 py-3 align-middle font-mono text-sm leading-tight text-white transition duration-300 ease-in-out focus:outline-none"
                />
              </label>
              {error ? <p className="text-sm text-rose-300">{error}</p> : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-base-400 text-xs">
                  We will generate structured results based on your criteria.
                </p>
                <Button
                  size="xs"
                  variant="muted"
                  className="min-w-32"
                  type="submit"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? "Creating..." : "Generate webset"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      </Wrapper>
    </section>
  );
};
