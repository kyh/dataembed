"use client";

import * as React from "react";
import { flushSync } from "react-dom";
import { Logo } from "@repo/ui/components/logo";
import { Spinner } from "@repo/ui/components/spinner";

import type { WebsetTableSession } from "../../results/[sessionId]/_components/webset-table";
import { WebsetTable } from "../../results/[sessionId]/_components/webset-table";

/**
 * The og:video scene: the results page's real `WebsetTable` (the
 * `@repo/datagrid` grid) filling in row by row, the way a run streams verified
 * rows. A real run needs an AI key and Postgres, so the rows are written here;
 * every fact in them is a public property of the project it names.
 *
 * Only `pnpm og:video` serves this page (see `next.config.ts`), and it drives
 * the clock through `window.ogSceneSeek` one frame at a time. Opened by hand,
 * the scene plays itself on a loop.
 */

declare global {
  interface Window {
    ogSceneSeek?: (ms: number) => void;
  }
}

/** One loop, in milliseconds; `scripts/og-video.ts` records exactly this long. */
const SCENE_DURATION_MS = 8000;

const QUERY = "Open-source vector databases you can self-host";

const QUERIES = [
  "open-source vector database",
  "self-hosted vector search engine",
  "vector similarity search on GitHub",
  "Postgres vector extension",
];

const ENRICHMENTS: WebsetTableSession["enrichments"] = [
  { format: "text", id: "name", label: "Name" },
  { format: "text", id: "license", label: "License" },
  { format: "text", id: "language", label: "Written in" },
];

const CRITERIA: WebsetTableSession["criteria"] = [
  {
    description: "The source code is published under an open license",
    id: "oss",
    label: "Open source",
  },
  { description: "It can run on infrastructure you operate", id: "self", label: "Self-hostable" },
];

type Verdict = WebsetTableSession["results"][number]["matchVerdict"];

interface SceneRow {
  url: string;
  name: string;
  license: string;
  language: string;
  oss: [Verdict, string];
  self: [Verdict, string];
  overall: Verdict;
}

const ROWS: SceneRow[] = [
  {
    language: "Rust",
    license: "Apache-2.0",
    name: "Qdrant",
    oss: ["match", "Licensed under the Apache License 2.0"],
    overall: "match",
    self: ["match", "Run it with Docker or from source"],
    url: "https://github.com/qdrant/qdrant",
  },
  {
    language: "Go",
    license: "Apache-2.0",
    name: "Milvus",
    oss: ["match", "Licensed under the Apache License 2.0"],
    overall: "match",
    self: ["match", "Deploy standalone or on Kubernetes"],
    url: "https://github.com/milvus-io/milvus",
  },
  {
    language: "Go",
    license: "BSD-3-Clause",
    name: "Weaviate",
    oss: ["match", "Licensed under the BSD 3-Clause license"],
    overall: "match",
    self: ["match", "Self-host with Docker or Kubernetes"],
    url: "https://github.com/weaviate/weaviate",
  },
  {
    language: "—",
    license: "Proprietary",
    name: "Pinecone",
    oss: ["no_match", "A closed-source managed service"],
    overall: "no_match",
    self: ["no_match", "Offered as a hosted service"],
    url: "https://www.pinecone.io",
  },
  {
    language: "C",
    license: "PostgreSQL",
    name: "pgvector",
    oss: ["match", "Released under the PostgreSQL License"],
    overall: "match",
    self: ["match", "An extension for your own Postgres"],
    url: "https://github.com/pgvector/pgvector",
  },
  {
    language: "Rust",
    license: "Apache-2.0",
    name: "Chroma",
    oss: ["match", "Licensed under the Apache License 2.0"],
    overall: "match",
    self: ["match", "Run the server locally or in Docker"],
    url: "https://github.com/chroma-core/chroma",
  },
  {
    language: "C++",
    license: "MIT",
    name: "Faiss",
    oss: ["match", "Licensed under the MIT license"],
    overall: "partial",
    self: ["partial", "A library to embed, not a database server"],
    url: "https://github.com/facebookresearch/faiss",
  },
  {
    language: "Rust",
    license: "Apache-2.0",
    name: "LanceDB",
    oss: ["match", "Licensed under the Apache License 2.0"],
    overall: "match",
    self: ["match", "Embedded, runs inside your app"],
    url: "https://github.com/lancedb/lancedb",
  },
  {
    language: "Java",
    license: "Apache-2.0",
    name: "Vespa",
    oss: ["match", "Licensed under the Apache License 2.0"],
    overall: "match",
    self: ["match", "Self-host with Docker or Kubernetes"],
    url: "https://github.com/vespa-engine/vespa",
  },
  {
    language: "C++",
    license: "GPL-3.0",
    name: "Typesense",
    oss: ["match", "Licensed under the GNU GPL v3.0"],
    overall: "match",
    self: ["match", "Run the binary or the Docker image"],
    url: "https://github.com/typesense/typesense",
  },
  {
    language: "Go",
    license: "Apache-2.0",
    name: "Vald",
    oss: ["match", "Licensed under the Apache License 2.0"],
    overall: "match",
    self: ["match", "Deploy on your own Kubernetes cluster"],
    url: "https://github.com/vdaas/vald",
  },
];

/** Each query's search finishes this far apart. */
const QUERY_STEP_MS = 300;
/** A row lands as an unverified candidate this long after the one before it… */
const ROW_STEP_MS = 450;
const FIRST_ROW_MS = 700;
/** …and is verified and extracted this long after it lands. */
const VERIFY_MS = 900;
/** The rows clear, last first, so the loop's end meets its empty start. */
const CLEAR_FROM_MS = 7300;
const CLEAR_STEP_MS = 60;

const rowLanding = (index: number) => FIRST_ROW_MS + index * ROW_STEP_MS;

const rowCleared = (index: number) => CLEAR_FROM_MS + (ROWS.length - 1 - index) * CLEAR_STEP_MS;

const sessionAt = (ms: number): WebsetTableSession => {
  const results: WebsetTableSession["results"] = [];
  for (const [index, row] of ROWS.entries()) {
    if (ms < rowLanding(index) || ms >= rowCleared(index)) {
      continue;
    }
    const verified = ms >= rowLanding(index) + VERIFY_MS;
    results.push({
      enrichmentValues: verified
        ? [
            { enrichmentId: "name", value: row.name },
            { enrichmentId: "license", value: row.license },
            { enrichmentId: "language", value: row.language },
          ]
        : [],
      evaluations: verified
        ? [
            { criterionId: "oss", evidence: row.oss[1], status: row.oss[0] },
            { criterionId: "self", evidence: row.self[1], status: row.self[0] },
          ]
        : [],
      id: `row-${index}`,
      matchVerdict: verified ? row.overall : "unknown",
      status: verified ? "completed" : "verifying",
      url: row.url,
    });
  }
  return { criteria: CRITERIA, enrichments: ENRICHMENTS, results };
};

const queryMark = (ms: number, index: number) =>
  ms >= (index + 1) * QUERY_STEP_MS && ms < CLEAR_FROM_MS ? "✓ " : "… ";

/** Pins every CSS and SVG animation on the page to the scene's clock. */
const seekAnimations = (ms: number) => {
  for (const animation of document.getAnimations()) {
    animation.pause();
    animation.currentTime = ms;
  }
  for (const svg of document.querySelectorAll("svg")) {
    svg.pauseAnimations();
    svg.setCurrentTime(ms / 1000);
  }
};

const useSceneClock = () => {
  const [ms, setMs] = React.useState(0);

  React.useEffect(() => {
    let frame = 0;
    let driven = false;
    const started = performance.now();
    const tick = (now: number) => {
      if (!driven) {
        setMs((now - started) % SCENE_DURATION_MS);
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);

    window.ogSceneSeek = (next: number) => {
      driven = true;
      cancelAnimationFrame(frame);
      flushSync(() => {
        setMs(next);
      });
      seekAnimations(next);
    };
    return () => {
      cancelAnimationFrame(frame);
      window.ogSceneSeek = undefined;
    };
  }, []);

  return ms;
};

export const WebsetScene = () => {
  const ms = useSceneClock();
  const session = sessionAt(ms);
  const verified = session.results.filter((result) => result.status === "completed").length;
  const done = verified === ROWS.length;

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="border-b">
        <div className="flex h-14 w-full items-center px-6">
          <Logo className="h-8 w-8" />
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 px-6 py-6">
        <div>
          <h1 className="truncate text-lg font-semibold">{QUERY}</h1>
          <p className="text-muted-foreground mt-1 flex items-center gap-2 text-sm">
            {done ? null : <Spinner className="size-3.5" />}
            <span>
              {done ? "Completed" : "Building"}
              {session.results.length > 0
                ? ` · ${verified}/${session.results.length} verified`
                : null}
            </span>
          </p>
        </div>
        <div className="text-muted-foreground flex flex-wrap gap-2 text-xs">
          {QUERIES.map((query, index) => (
            <span key={query} className="bg-muted rounded-full px-2 py-0.5">
              {queryMark(ms, index)}
              {query}
            </span>
          ))}
        </div>
        <WebsetTable session={session} height={440} />
      </div>
    </div>
  );
};
