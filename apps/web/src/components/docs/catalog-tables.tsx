import defaultMdxComponents from "fumadocs-ui/mdx";

import type { DocCell, DocTable, Naming } from "#/lib/docs/catalog-tables.ts";
import {
  agentToolTable,
  excludedTable,
  placesTable,
  scopeTable,
  uiSpecTable,
} from "#/lib/docs/catalog-tables.ts";

const Table = defaultMdxComponents.table;

const Cell = ({ cell }: { cell: DocCell }) => (cell.code ? <code>{cell.text}</code> : cell.text);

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

/** `<Scopes />`: every scope, from `SCOPE_INFOS`. */
export const Scopes = () => <CatalogTable table={scopeTable()} />;

/** `<AgentTools />`: every agent tool with its scope and role; `naming="operations"` for the API. */
export const AgentTools = ({ naming = "tools" }: { naming?: Naming }) => (
  <CatalogTable table={agentToolTable(naming)} />
);

/** `<ExcludedOperations />`: what only people signed in do, and why. */
export const ExcludedOperations = () => <CatalogTable table={excludedTable()} />;

/** `<Places />`: every place a panel can fill, from `PLACES`. */
export const Places = () => <CatalogTable table={placesTable()} />;

/** `<UiSpecCatalog />`: every node a workspace plugin's spec may hold, from `uiNodeSchema`. */
export const UiSpecCatalog = () => <CatalogTable table={uiSpecTable()} />;
