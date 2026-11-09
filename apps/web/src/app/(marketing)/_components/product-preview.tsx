import type { ReactNode } from "react";
import { DatabaseIcon, LoaderCircleIcon, PencilIcon, SparklesIcon, Undo2Icon } from "lucide-react";
import { Trace, TraceItem } from "@repo/ui/components/ai/trace";
import { cn } from "cn";

/**
 * A still of the product for the landing page: a records grid with an AI fill at work on a
 * column, and the copilot beside it having made a change it offers to undo. Decorative — the
 * page's text says the same — so it is hidden from assistive technology.
 */

interface PreviewRow {
  company: string;
  domain: string | null;
  /** The AI fill's value; null until the fill reaches the row. */
  fit: string | null;
  stage: string;
}

const ROWS: PreviewRow[] = [
  { company: "Acme Corp", domain: "acme.example", fit: "Strong fit", stage: "Customer" },
  { company: "Globex", domain: null, fit: null, stage: "Lead" },
  { company: "Initech", domain: "initech.example", fit: "Weak fit", stage: "Prospect" },
  { company: "Umbrella", domain: "umbrella.example", fit: null, stage: "Prospect" },
  { company: "Hooli", domain: "hooli.example", fit: "Strong fit", stage: "Prospect" },
];

const FILLED = ROWS.filter((row) => row.fit !== null).length;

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
      <span className="rounded-sm bg-base-800 px-1.5 text-[10px] text-base-400">{ROWS.length}</span>
      <span className="ml-auto flex items-center gap-1.5 rounded-md border border-base-700 px-2 py-0.5 text-xs text-base-300">
        <LoaderCircleIcon className="size-3 animate-spin motion-reduce:animate-none" />
        Fill ICP fit · {FILLED}/{ROWS.length}
      </span>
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
          <Cell className={row.fit ? "text-white" : "text-base-600"}>{row.fit ?? "—"}</Cell>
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
      <TraceItem status="done" icon={<PencilIcon />} label="Updated a record in companies" />
    </Trace>
    <div className="flex items-center gap-2 rounded-md border border-base-700 bg-base-900 p-2.5">
      <p className="min-w-0 flex-1 truncate font-mono text-[10px] text-base-300">
        Globex · stage: lead
      </p>
      <span className="flex items-center gap-1 rounded-md border border-base-700 px-2 py-0.5 text-base-300">
        <Undo2Icon className="size-3" />
        Undo
      </span>
    </div>
    <p className="text-base-300">
      <span className="text-white underline decoration-base-600">Globex</span> has no website, so I
      set it to Lead.
    </p>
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
