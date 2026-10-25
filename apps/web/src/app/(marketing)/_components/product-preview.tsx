import type { ReactNode } from "react";
import { CircleDashedIcon, DatabaseIcon, PencilIcon, SparklesIcon } from "lucide-react";
import { LoaderGrid } from "@repo/ui/components/ai/loading-state";
import { ShimmerText } from "@repo/ui/components/ai/shimmer-text";
import { Trace, TraceItem } from "@repo/ui/components/ai/trace";
import { cn } from "cn";

/**
 * A still of the product for the landing page: a records grid with an AI column filling in, and
 * the copilot beside it asking before a write. Decorative — the page's text says the same — so
 * it is hidden from assistive technology.
 */

type FitCell =
  | { kind: "done"; sources: number; value: string }
  | { kind: "running" }
  | { kind: "queued" };

interface PreviewRow {
  company: string;
  domain: string | null;
  fit: FitCell;
  stage: string;
}

const ROWS: PreviewRow[] = [
  {
    company: "Acme Corp",
    domain: "acme.example",
    fit: { kind: "done", sources: 3, value: "Strong fit" },
    stage: "Customer",
  },
  { company: "Globex", domain: null, fit: { kind: "running" }, stage: "Lead" },
  {
    company: "Initech",
    domain: "initech.example",
    fit: { kind: "done", sources: 2, value: "Weak fit" },
    stage: "Prospect",
  },
  { company: "Umbrella", domain: "umbrella.example", fit: { kind: "queued" }, stage: "Prospect" },
  {
    company: "Hooli",
    domain: "hooli.example",
    fit: { kind: "done", sources: 4, value: "Strong fit" },
    stage: "Prospect",
  },
];

const Fit = ({ cell }: { cell: FitCell }) => {
  if (cell.kind === "running") {
    return (
      <span className="flex items-center gap-1.5 text-base-400">
        <span className="size-1.5 animate-pulse rounded-full bg-accent-400 motion-reduce:animate-none" />
        <ShimmerText>Calculating…</ShimmerText>
      </span>
    );
  }
  if (cell.kind === "queued") {
    return (
      <span className="flex items-center gap-1.5 text-base-500">
        <CircleDashedIcon className="size-3" />
        Queued
      </span>
    );
  }
  return (
    <span className="flex items-center gap-2">
      <span className="text-white">{cell.value}</span>
      <span className="rounded-sm border border-base-700 px-1 text-[10px] text-base-400">
        {cell.sources} sources
      </span>
    </span>
  );
};

const Cell = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div
    className={cn(
      "flex h-9 min-w-0 items-center truncate border-b border-base-800 px-3",
      className,
    )}
  >
    {children}
  </div>
);

const Grid = () => (
  <div className="min-w-0 flex-1 overflow-hidden text-xs">
    <div className="flex h-10 items-center gap-2 border-b border-base-800 px-3 text-sm text-white">
      <DatabaseIcon className="size-3.5 text-base-400" />
      Companies
      <span className="rounded-sm bg-base-800 px-1.5 text-[10px] text-base-400">5</span>
    </div>
    <div className="grid grid-cols-[1fr_0.9fr_1.4fr] text-base-400 sm:grid-cols-[1.2fr_1.3fr_0.9fr_1.4fr]">
      <Cell className="font-medium">Company</Cell>
      <Cell className="hidden font-medium sm:flex">Domain</Cell>
      <Cell className="font-medium">Stage</Cell>
      <Cell className="gap-1 font-medium text-accent-300">
        <SparklesIcon className="size-3" />
        ICP fit
      </Cell>
      {ROWS.map((row) => (
        <div key={row.company} className="contents">
          <Cell className="text-white">{row.company}</Cell>
          <Cell
            className={cn(
              "hidden sm:flex",
              row.domain ? "underline decoration-base-700" : "text-base-600",
            )}
          >
            {row.domain ?? "—"}
          </Cell>
          <Cell>{row.stage}</Cell>
          <Cell>
            <Fit cell={row.fit} />
          </Cell>
        </div>
      ))}
    </div>
  </div>
);

const Copilot = () => (
  <div className="hidden w-72 shrink-0 flex-col gap-3 border-l border-base-800 bg-base-900/60 p-3 text-xs md:flex">
    <div className="flex items-center gap-2 text-sm text-white">
      <SparklesIcon className="size-3.5" />
      Copilot
    </div>
    <p className="ml-auto max-w-[85%] rounded-lg bg-base-800 px-2.5 py-1.5 text-white">
      Which companies have no website? Mark them as leads.
    </p>
    <Trace className="[&_[data-slot=trace-line]]:text-xs">
      <TraceItem status="done" icon={<DatabaseIcon />} label="Searched companies" />
      <TraceItem status="running" label="Reading a record in companies" />
    </Trace>
    <p className="text-base-300">
      <span className="text-white underline decoration-base-600">Globex</span> has no website.
      I&apos;ll set it to Lead.
    </p>
    <div className="flex flex-col gap-2 rounded-md border border-base-700 bg-base-900 p-2.5">
      <p className="flex items-center gap-1.5 font-medium text-white">
        <PencilIcon className="size-3" />
        Update a record in companies?
      </p>
      <p className="rounded-sm bg-base-800 px-2 py-1 font-mono text-[10px] text-base-300">
        stage: lead
      </p>
      <div className="flex justify-end gap-1.5">
        <span className="rounded-md border border-base-700 px-2 py-0.5 text-base-300">Deny</span>
        <span className="rounded-md bg-white px-2 py-0.5 text-black">Approve</span>
      </div>
    </div>
    <div className="mt-auto flex items-center gap-2 text-base-400">
      <LoaderGrid />
      <ShimmerText>Waiting for your go-ahead</ShimmerText>
    </div>
  </div>
);

export const ProductPreview = () => (
  <div
    aria-hidden="true"
    className="relative mx-auto flex w-full max-w-5xl overflow-hidden rounded-xl border border-base-800 bg-base-950 text-left shadow-2xl"
  >
    <Grid />
    <Copilot />
  </div>
);
