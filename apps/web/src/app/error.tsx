"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@repo/ui/components/button";

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

const ErrorPage = ({ error, reset }: ErrorPageProps) => {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="bg-base-950 flex min-h-svh flex-col items-center justify-center gap-4 px-8 text-center">
      <p className="text-base-500 font-mono text-sm">Error</p>
      <h1 className="font-display text-3xl text-white sm:text-4xl">Something went wrong.</h1>
      <p className="text-base-400 max-w-md text-sm text-balance">
        An unexpected error occurred on our side — trying again usually fixes it.
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        <Button variant="alternative" onClick={() => reset()}>
          Try again
        </Button>
        <Button variant="muted" render={<Link href="/" />} nativeButton={false}>
          Go home
        </Button>
      </div>
    </div>
  );
};

export default ErrorPage;
