import {
  PreviewBar,
  PreviewHeader,
  PreviewText,
  PreviewWindow,
} from "@repo/ui/components/preview-window";
import { cn } from "cn";
import type { ReactNode } from "react";

const TILES = ["w-16", "w-20", "w-14"];
const BARS = ["h-10", "h-16", "h-12", "h-24", "h-20", "h-32", "h-28", "h-36", "h-30", "h-40"];

const CELLS = [
  ["w-16", "w-12"],
  ["w-22", "w-14"],
  ["w-18", "w-20"],
  ["w-14", "w-22", "w-16"],
  ["w-20", "w-12", "w-18"],
];

const COLUMNS = 4;
const ROWS = ["w-32", "w-24", "w-36", "w-28", "w-20", "w-32", "w-24", "w-28"];

export const PREVIEW_COLUMN = "w-22 shrink-0";

/** The head of a preview: an icon and a name, each a shape until it is known. */
export const PreviewTitle = ({ icon, title }: { icon: ReactNode; title: string | null }) => (
  <PreviewHeader>
    {icon === null ? (
      <span className="size-4 shrink-0 rounded-sm bg-foreground/6" />
    ) : (
      <span className="shrink-0 text-muted-foreground">{icon}</span>
    )}
    {title === null || title === "" ? (
      <PreviewBar className="w-24" />
    ) : (
      <PreviewText tone="strong">{title}</PreviewText>
    )}
  </PreviewHeader>
);

/** `columns`: how many a row has after its first, each `PREVIEW_COLUMN` wide. */
export const PreviewRows = ({
  columns = COLUMNS,
  first,
}: {
  columns?: number;
  first?: readonly string[];
}) => (
  <div className="flex flex-col divide-y divide-foreground/6">
    {ROWS.map((width, row) => {
      const label = first?.[row];

      return (
        <div key={`${width}-${String(row)}`} className="flex h-10 items-center gap-8 px-5">
          <span className="w-48 shrink-0">
            {label === undefined ? (
              <PreviewBar className={width} />
            ) : (
              <PreviewText index={row}>{label}</PreviewText>
            )}
          </span>
          {CELLS.slice(0, columns).map((cells, column) => (
            <span key={cells.join(" ")} className={PREVIEW_COLUMN}>
              <PreviewBar className={cells[(row + column) % cells.length]} />
            </span>
          ))}
        </div>
      );
    })}
  </div>
);

export const PreviewChart = () => (
  <div className="flex items-end gap-2.5 px-5 pt-8">
    {BARS.map((height) => (
      <span
        key={height}
        className={cn(
          "flex-1 rounded-t-sm bg-foreground/6",
          height,
          height === "h-40" && "bg-foreground/12",
        )}
      />
    ))}
  </div>
);

/** The app before there is anything to show in it. `title` names it as soon as there is one. */
export const AppPreview = ({
  icon,
  rows,
  title,
}: {
  icon: ReactNode;
  rows?: readonly string[];
  title: string | null;
}) => (
  <PreviewWindow>
    <PreviewTitle icon={icon} title={title} />
    <div className="grid grid-cols-3 gap-3 p-5">
      {TILES.map((width) => (
        <div
          key={width}
          className="flex flex-col gap-3 rounded-card border border-foreground/6 p-4"
        >
          <PreviewBar className={width} />
          <PreviewBar variant="block" className="h-4 w-12" />
        </div>
      ))}
    </div>
    <div className="mx-5 mb-5 rounded-card border border-foreground/6">
      <PreviewChart />
    </div>
    <div className="mx-5 rounded-card border border-foreground/6">
      <PreviewRows first={rows} />
    </div>
  </PreviewWindow>
);
