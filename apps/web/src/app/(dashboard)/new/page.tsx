"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";

import type { Category } from "../../(marketing)/_components/category-chips";
import { CategoryChips } from "../../(marketing)/_components/category-chips";
import { useTRPCClient } from "@/trpc/react";

const NewWebsetPage = () => {
  const router = useRouter();
  const trpcClient = useTRPCClient();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("companies");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const trimmed = query.trim();
    if (!trimmed) {
      setError("Describe what you want to find.");
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      const created = await trpcClient.search.createSession.mutate({
        originalQuery: trimmed,
        category,
      });
      router.push(`/results/${created.session.id}`);
    } catch (cause) {
      console.error(cause);
      setError("Could not create the webset. Please try again.");
      setIsSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <h1 className="text-xl font-semibold">New webset</h1>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="query">What are you looking for?</Label>
          <Input
            id="query"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="AI research-agent startups founded since 2023 in Europe"
          />
        </div>
        <CategoryChips value={category} onChange={setCategory} />
        {error ? <p className="text-destructive text-sm">{error}</p> : null}
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? "Creating…" : "Create webset"}
        </Button>
      </form>
    </div>
  );
};

export default NewWebsetPage;
