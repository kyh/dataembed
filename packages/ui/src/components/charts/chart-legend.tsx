import { cn } from "cn";

/** A chart's series and lines by color: a dashed swatch for a reference or the period before. */
export const ChartLegend = ({
  className,
  items,
}: {
  className?: string;
  items: readonly { color: string; dashed?: boolean; label: string }[];
}) => (
  <ul className={cn("flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground", className)}>
    {items.map((item) => (
      <li key={item.label} className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className={cn(
            "shrink-0",
            item.dashed === true ? "h-0 w-3 border-t-2 border-dashed" : "size-2 rounded-sm",
          )}
          style={item.dashed === true ? { borderColor: item.color } : { background: item.color }}
        />
        {item.label}
      </li>
    ))}
  </ul>
);
