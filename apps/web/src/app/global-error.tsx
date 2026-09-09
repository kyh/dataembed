"use client";

import { useEffect } from "react";

interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

// Catches errors thrown by the root layout itself, so it replaces the layout
// entirely and must render its own <html>/<body>. Kept dependency-free — the
// providers and fonts the app usually supplies may be exactly what failed.
const GlobalError = ({ error, reset }: GlobalErrorProps) => {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <body className="bg-base-950 font-sans text-white antialiased">
        <div className="flex min-h-svh flex-col items-center justify-center gap-4 px-8 text-center">
          <p className="text-base-500 font-mono text-sm">Error</p>
          <h1 className="font-display text-3xl text-white sm:text-4xl">Something went wrong.</h1>
          <p className="text-base-400 max-w-md text-sm text-balance">
            The application failed to load. Trying again usually fixes it.
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="bg-base-50 text-base-950 hover:bg-base-200 mt-4 inline-flex h-9 items-center rounded-md px-4 text-sm font-medium transition-colors"
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
};

export default GlobalError;
