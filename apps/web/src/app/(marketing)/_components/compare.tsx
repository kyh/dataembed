import { Text, TwoTone } from "#/components/site/text.tsx";

import { Grid } from "./grid.tsx";
import { Wrapper } from "./wrapper.tsx";

const ROWS: { label: string; offTheShelf: string; generated: string; dataembed: string }[] = [
  {
    dataembed: "You, from pieces we design",
    generated: "You",
    label: "Who decides how it works",
    offTheShelf: "Its maker",
  },
  {
    dataembed: "Every table, or a finished demo",
    generated: "A blank page",
    label: "Where you start",
    offTheShelf: "The screens it comes with",
  },
  {
    dataembed: "We do",
    generated: "You",
    label: "Who keeps it running",
    offTheShelf: "Its maker",
  },
  {
    dataembed: "Ask, and it's live for you",
    generated: "Change the code, then deploy it",
    label: "To change how it works",
    offTheShelf: "Its settings, or wait for its maker",
  },
  {
    dataembed: "A Just-me layer over the same rows",
    generated: "Build it in",
    label: "A version for one person",
    offTheShelf: "As far as its settings go",
  },
  {
    dataembed: "Undo, and a log of who did what",
    generated: "Build it in",
    label: "When someone makes a mistake",
    offTheShelf: "Depends on the app",
  },
  {
    dataembed: "The same tools as you, over MCP",
    generated: "Build it in",
    label: "Your own agent",
    offTheShelf: "Depends on the app",
  },
];

/** Between software that comes finished and software you generate yourself, row by row. */
export const Compare = () => (
  <section id="compare">
    <Wrapper className="py-24">
      <Grid className="gap-y-12">
        <div className="col-span-12 lg:col-span-4">
          <Text tag="h2" variant="displaySM" className="font-medium tracking-tight text-balance">
            <TwoTone
              lead="Between off the shelf and from scratch."
              rest="Your shape, our upkeep."
            />
          </Text>
          <Text variant="textSM" className="text-muted-foreground mt-6 max-w-sm text-pretty">
            Most software asks you to work the way its maker imagined. Generating your own means
            designing it, running it and looking after it. Here we keep improving the pieces, and
            the app you make from them is yours to change.
          </Text>
        </div>
        <div className="bg-muted col-span-12 overflow-x-auto rounded-xl p-2 lg:col-span-8">
          <table className="w-full min-w-xl md:min-w-2xl text-left text-sm">
            <thead>
              <tr className="text-muted-foreground">
                <th scope="col" className="p-4 font-normal">
                  <span className="sr-only">Capability</span>
                </th>
                <th
                  scope="col"
                  className="text-foreground bg-background rounded-t-lg p-4 font-medium"
                >
                  Dataembed
                </th>
                <th scope="col" className="p-4 font-normal">
                  Off-the-shelf software
                </th>
                <th scope="col" className="p-4 font-normal">
                  An app you generate
                </th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row, index) => (
                <tr key={row.label} className="border-border border-t">
                  <th scope="row" className="text-foreground p-4 font-normal">
                    {row.label}
                  </th>
                  <td
                    className={
                      index === ROWS.length - 1
                        ? "bg-background text-foreground rounded-b-lg p-4"
                        : "bg-background text-foreground p-4"
                    }
                  >
                    {row.dataembed}
                  </td>
                  <td className="text-muted-foreground p-4">{row.offTheShelf}</td>
                  <td className="text-muted-foreground p-4">{row.generated}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Grid>
    </Wrapper>
  </section>
);
