"use client";

import { useEffect } from "react";

import "./styles/globals.css";

interface GlobalErrorProps {
  error: unknown;
  retry: () => void;
}

// Catches errors thrown by the root layout itself, so it replaces the layout entirely and renders
// its own document: <html>, <body>, its title and the stylesheet (Next hands it none of the
// layout's). Otherwise dependency-free — the providers and fonts the app usually supplies may be
// exactly what failed.
const GlobalError = ({ error, retry }: GlobalErrorProps) => {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en" className="dark">
      <body className="bg-base-950 font-sans text-white antialiased">
        <title>Something went wrong</title>
        <div className="flex min-h-svh flex-col items-center justify-center gap-4 px-8 text-center">
          <p className="text-base-500 font-mono text-sm">Error</p>
          <h1 className="font-display text-3xl text-white sm:text-4xl">Something went wrong.</h1>
          <p className="text-base-400 max-w-md text-sm text-balance">
            The application failed to load. Trying again usually fixes it.
          </p>
          <button
            type="button"
            onClick={() => retry()}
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
