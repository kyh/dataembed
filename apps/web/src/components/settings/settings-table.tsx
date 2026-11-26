import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

interface SettingsTableColumn {
  label: string;
  /** Named for screen readers only (a column of row buttons). */
  srOnly?: boolean;
}

/** A settings list as a table (members, invitations, API keys, apps): it scrolls when narrow. */
export const SettingsTable = ({
  children,
  columns,
}: {
  /** The rows. */
  children: ReactNode;
  columns: readonly SettingsTableColumn[];
}) => (
  <div className="relative min-w-0 overflow-x-auto">
    <table className="w-full min-w-[40rem] text-left text-sm">
      <thead className="border-b text-xs text-muted-foreground">
        <tr>
          {columns.map((column) =>
            column.srOnly === true ? (
              <th key={column.label} scope="col" className="pb-2">
                <span className="sr-only">{column.label}</span>
              </th>
            ) : (
              <th key={column.label} scope="col" className="pr-3 pb-2 font-medium">
                {column.label}
              </th>
            ),
          )}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);

/** What a settings list shows while it has nothing in it. */
export const EmptyNote = ({ children, icon: Icon }: { children: ReactNode; icon: LucideIcon }) => (
  <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
    <Icon className="size-5" aria-hidden="true" />
    {children}
  </div>
);
