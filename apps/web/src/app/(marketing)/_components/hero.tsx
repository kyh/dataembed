"use client";

import React, { useState } from "react";

import type { Category } from "./category-chips";
import Link from "next/link";
import { Button } from "@repo/ui/components/button";

import { CategoryChips } from "./category-chips";
import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { useCreateWebset } from "./use-create-webset";
import { Wrapper } from "./wrapper";

export const Hero = () => {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("companies");
  const { submit, error, isSubmitting } = useCreateWebset({
    empty: "Enter a query to begin.",
    failure: "We couldn't process that query. Please try again.",
  });

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await submit(query, category);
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
            alternative to Exa Websets.
          </Text>
          <div className="mt-8 flex w-full flex-wrap items-center justify-center gap-2">
            <Button
              variant="alternative"
              render={<Link href="/auth/register" />}
              nativeButton={false}
            >
              Get started
            </Button>
            <Button variant="muted" render={<Link href="/docs" />} nativeButton={false}>
              Read the docs
            </Button>
          </div>
        </div>
        <div className="relative">
          <div className="absolute inset-0 mx-auto max-w-2xl animate-pulse bg-white/30 blur"></div>
          <div className="bg-base-900 relative mx-auto mt-8 max-w-2xl rounded-lg p-4 text-white">
            <form className="space-y-4" onSubmit={handleSubmit}>
              <div className="space-y-3">
                <p className="text-base-300 block text-left text-sm font-medium">
                  What are you looking for?
                </p>
                <CategoryChips
                  label="What are you looking for?"
                  value={category}
                  onChange={setCategory}
                />
              </div>
              <label className="flex flex-col gap-2 text-left">
                <span className="text-base-300 text-sm font-medium">Describe your search</span>
                <textarea
                  id="query"
                  name="query"
                  rows={4}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="AI startups in San Francisco that raised a Series A in the last year"
                  className="placeholder-base-500 border-base-700/60 bg-base-900 focus:border-accent-500 block w-full resize-none rounded-md border px-4 py-3 align-middle font-mono text-sm leading-tight text-white transition duration-300 ease-in-out focus:outline-none"
                />
              </label>
              {error ? <p className="text-sm text-rose-300">{error}</p> : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-base-400 text-xs">
                  Every row is verified against your criteria, with cited evidence.
                </p>
                <Button variant="muted" className="min-w-32" type="submit" disabled={isSubmitting}>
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
