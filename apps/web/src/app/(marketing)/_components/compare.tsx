import { CheckIcon, MinusIcon } from "lucide-react";

import { Text, TwoTone } from "#/components/site/text.tsx";

import { Grid } from "./grid.tsx";
import { Wrapper } from "./wrapper.tsx";

type Cell = boolean | string;

const ROWS: { label: string; readOnly: Cell; dataembed: Cell }[] = [
  { dataembed: true, label: "Ask a question, get a dashboard", readOnly: true },
  { dataembed: true, label: "Filters, and the change from the period before", readOnly: true },
  { dataembed: true, label: "The SQL and rows behind a number", readOnly: true },
  {
    dataembed: "In place, with Undo",
    label: "Fix the record behind a number",
    readOnly: "In another tool",
  },
  {
    dataembed: "Same tools as you, over MCP",
    label: "Let your own agent act on the data",
    readOnly: false,
  },
  {
    dataembed: "Waits for a person's approval",
    label: "A delete an agent asks for",
    readOnly: false,
  },
  {
    dataembed: "Read-write, or read-only if you pick",
    label: "Database access",
    readOnly: "Read-only",
  },
];

const CellText = ({ cell, name }: { cell: Cell; name: string }) => {
  if (cell === true) {
    return <CheckIcon aria-label={`${name}: yes`} className="text-foreground size-4" />;
  }

  if (cell === false) {
    return <MinusIcon aria-label={`${name}: no`} className="text-muted-foreground size-4" />;
  }

  return cell;
};

/** Where a read-only dashboard tool stops and Dataembed goes on, row by row. */
export const Compare = () => (
  <section id="compare">
    <Wrapper className="py-24">
      <Grid className="gap-y-12">
        <div className="col-span-12 lg:col-span-4">
          <Text tag="h2" variant="displaySM" className="font-medium tracking-tight text-balance">
            <TwoTone
              lead="Not just another dashboard."
              rest="The half that comes after the chart."
            />
          </Text>
          <Text variant="textSM" className="text-muted-foreground mt-6 max-w-sm text-pretty">
            Dashboard tools ask for read-only credentials because reading is all they do. Dataembed
            reads the same way, then lets you, and the agents you trust, change what the numbers
            point at.
          </Text>
        </div>
        <div className="bg-muted col-span-12 overflow-x-auto rounded-xl p-2 lg:col-span-8">
          <table className="w-full min-w-xl text-left text-sm">
            <thead>
              <tr className="text-muted-foreground">
                <th scope="col" className="p-4 font-normal">
                  <span className="sr-only">Capability</span>
                </th>
                <th scope="col" className="p-4 font-normal">
                  Read-only dashboard tools
                </th>
                <th
                  scope="col"
                  className="text-foreground bg-background rounded-t-lg p-4 font-medium"
                >
                  Dataembed
                </th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row, index) => (
                <tr key={row.label} className="border-border border-t">
                  <th scope="row" className="text-foreground p-4 font-normal">
                    {row.label}
                  </th>
                  <td className="text-muted-foreground p-4">
                    <CellText cell={row.readOnly} name="Read-only dashboard tools" />
                  </td>
                  <td
                    className={
                      index === ROWS.length - 1
                        ? "bg-background text-foreground rounded-b-lg p-4"
                        : "bg-background text-foreground p-4"
                    }
                  >
                    <CellText cell={row.dataembed} name="Dataembed" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Grid>
    </Wrapper>
  </section>
);
