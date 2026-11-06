import defaultMdxComponents from "fumadocs-ui/mdx";

import type { DocCell, DocTable, Naming, ScopeGroup } from "@/lib/docs/catalog-tables";
import { agentToolTable, excludedTable, scopeTable, slotsTable } from "@/lib/docs/catalog-tables";

const Table = defaultMdxComponents.table;

const Cell = ({ cell }: { cell: DocCell }) => (cell.code ? <code>{cell.text}</code> : cell.text);

/** A table from the contract, styled like the docs' Markdown tables. */
const CatalogTable = ({ table }: { table: DocTable }) => (
  <Table>
    <thead>
      <tr>
        {table.columns.map((column) => (
          <th key={column}>{column}</th>
        ))}
      </tr>
    </thead>
    <tbody>
      {table.rows.map((row) => {
        const [first] = row;
        return (
          <tr key={first?.text}>
            {row.map((cell, index) => (
              <td key={table.columns[index]}>
                <Cell cell={cell} />
              </td>
            ))}
          </tr>
        );
      })}
    </tbody>
  </Table>
);

/** `<Scopes group="standard" />` or `group="admin"`: one group of scopes, from `SCOPES`. */
export const Scopes = ({ group = "standard" }: { group?: ScopeGroup }) => (
  <CatalogTable table={scopeTable(group)} />
);

/** `<AgentTools />`: every agent tool with its scope and role; `naming="operations"` for the API. */
export const AgentTools = ({ naming = "tools" }: { naming?: Naming }) => (
  <CatalogTable table={agentToolTable(naming)} />
);

/** `<ExcludedOperations />`: what only people signed in do, and why. */
export const ExcludedOperations = () => <CatalogTable table={excludedTable()} />;

/** `<Slots />`: every slot a panel can fill, from `SLOTS`. */
export const Slots = () => <CatalogTable table={slotsTable()} />;
