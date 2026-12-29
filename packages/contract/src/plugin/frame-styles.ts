import type { SelectOptionColor } from "../field/field-schema.ts";

const OPTION_TINTS = {
  amber: "#f59e0b",
  blue: "#3b82f6",
  gray: "color-mix(in oklab, var(--muted-foreground) 60%, transparent)",
  green: "#22c55e",
  indigo: "#6366f1",
  orange: "#f97316",
  pink: "#ec4899",
  purple: "#a855f7",
  red: "#ef4444",
  teal: "#14b8a6",
} satisfies Record<SelectOptionColor, string>;

/**
 * What a frame's author can style with, by class, so its HTML looks like the app's components:
 * each rule reads the theme tokens the host sets on the frame's root (`--background`, `--primary`…),
 * which these defaults stand in for until it does. The author's own styles come after and win.
 */
export const FRAME_CLASSES = {
  "de-badge": "A short label; data-color (a select option color) tints it, as a tag",
  "de-button":
    "A button; data-variant secondary, outline or destructive (default primary), disabled dims it",
  "de-callout": "A note set apart; data-tone warning or destructive",
  "de-card": "A white card of its own, its children in a column",
  "de-grid": "Children in equal columns that wrap on a narrow panel",
  "de-heading": "A section title",
  "de-input": "A text box, or a select",
  "de-muted": "Secondary text",
  "de-progress": "On a <progress>: a thin bar",
  "de-row": "Children in a row that wraps",
  "de-separator": "On an <hr>: a line between parts",
  "de-stack": "Children in a column",
  "de-stat": "A number with its label: de-stat-label, then de-stat-value",
  "de-table": "On a <table>: muted headers, ruled rows",
} as const;

const tintRules = Object.entries(OPTION_TINTS)
  .map(([color, value]) => `[data-color="${color}"]{--de-tint:${value}}`)
  .join("");

export const FRAME_STYLES = [
  ":root{--background:#fafaf9;--foreground:#1c1917;--card:#fff;--primary:#1c1917;--primary-foreground:#fafaf9;--secondary:#f0efed;--secondary-foreground:#1c1917;--muted:#f0efed;--muted-foreground:#78716c;--destructive:#dc2626;--border:#e7e5e4;--input:#e7e5e4;--ring:#a8a29e;--radius:0.5rem;--de-edge:0 0 0 .5px color-mix(in oklab,var(--foreground) 12%,transparent),0 1px 1px -1px rgb(0 0 0/10%),0 1px 2px rgb(0 0 0/5%);--de-edge-hover:0 0 0 .5px color-mix(in oklab,var(--foreground) 20%,transparent),0 1px 3px rgb(0 0 0/7%)}",
  ":root{color-scheme:var(--color-scheme,normal);font:13px/1.5 ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;color:var(--foreground)}",
  "body{margin:0;background:transparent}",
  "a{color:var(--primary);text-underline-offset:4px}",
  ".de-stack{display:flex;flex-direction:column;gap:16px}",
  ".de-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}",
  ".de-grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}",
  ".de-card,.de-stat{border-radius:calc(var(--radius) * 1.25);background:var(--card);box-shadow:var(--de-edge)}",
  ".de-card{display:flex;flex-direction:column;gap:12px;padding:16px}",
  ".de-heading{margin:0;font-size:14px;font-weight:500}",
  ".de-muted{color:var(--muted-foreground)}",
  ".de-stat{display:flex;flex-direction:column;gap:4px;padding:12px}",
  ".de-stat-label{font-size:12px;color:var(--muted-foreground)}",
  ".de-stat-value{font-size:24px;font-weight:600;font-variant-numeric:tabular-nums}",
  ".de-button{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:28px;padding:0 10px;border:0;border-radius:calc(var(--radius) * .75);background:var(--primary);color:var(--primary-foreground);font:inherit;font-weight:500;cursor:pointer;transition:box-shadow 140ms,scale 160ms}",
  ".de-button:active{scale:.97}",
  '.de-button:is([data-variant="secondary"],[data-variant="outline"]){background:var(--card);box-shadow:var(--de-edge);color:var(--foreground)}',
  '.de-button:is([data-variant="secondary"],[data-variant="outline"]):hover{box-shadow:var(--de-edge-hover)}',
  '.de-button[data-variant="destructive"]{background:color-mix(in oklab,var(--destructive) 9%,transparent);color:var(--destructive)}',
  ".de-button:disabled{background:color-mix(in oklab,var(--foreground) 10%,transparent);color:var(--muted-foreground);box-shadow:none;cursor:default}",
  ".de-input{height:32px;padding:0 10px;border:0;border-radius:calc(var(--radius) * .875);background:var(--card);box-shadow:var(--de-edge);color:inherit;font:inherit}",
  ".de-button:focus-visible,.de-input:focus-visible{outline:2px solid var(--ring);outline-offset:2px}",
  ".de-badge{display:inline-flex;align-items:center;gap:6px;width:fit-content;height:20px;padding:0 7px;border-radius:5px;background:color-mix(in oklab,var(--foreground) 7%,transparent);color:var(--muted-foreground);font-size:12px;font-weight:500}",
  '.de-badge[data-color]:not([data-color="gray"]){background:color-mix(in oklab,var(--de-tint) 16%,transparent);color:color-mix(in oklab,var(--de-tint) 65%,var(--foreground))}',
  tintRules,
  ".de-table{width:100%;border-collapse:collapse}",
  ".de-table th{text-align:left;font-size:12px;font-weight:500;color:var(--muted-foreground)}",
  ".de-table th,.de-table td{padding:8px 12px;border-bottom:1px solid var(--border)}",
  ".de-callout{display:flex;flex-direction:column;gap:2px;padding:10px 12px;border-radius:var(--radius);background:var(--muted)}",
  '.de-callout[data-tone="warning"]{background:color-mix(in oklab,#f59e0b 12%,transparent)}',
  '.de-callout[data-tone="destructive"]{background:color-mix(in oklab,var(--destructive) 10%,transparent);color:var(--destructive)}',
  ".de-progress{appearance:none;width:100%;height:6px;border:0;border-radius:999px;background:var(--muted);overflow:hidden}",
  ".de-progress::-webkit-progress-bar{background:var(--muted)}",
  ".de-progress::-webkit-progress-value{background:var(--primary)}",
  ".de-progress::-moz-progress-bar{background:var(--primary)}",
  ".de-separator{border:0;border-top:1px solid var(--border);margin:0}",
].join("");
