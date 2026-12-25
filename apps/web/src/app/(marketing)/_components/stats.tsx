import { UI_SPEC_EXAMPLES } from "@repo/contract/plugin/ui-spec-examples";

import { Text, TwoTone } from "#/components/site/text.tsx";

import { Grid } from "./grid.tsx";
import { MEMBER_TOOLS } from "./member-tools.ts";
import { Wrapper } from "./wrapper.tsx";

const STATS = [
  {
    label:
      "Components to build a page from: numbers, charts, funnels, maps, tables, buttons, filters",
    value: Object.keys(UI_SPEC_EXAMPLES).length,
  },
  {
    label:
      "Tools any member's agent can call over MCP, the same set the copilot has. Owners and admins get more",
    value: MEMBER_TOOLS.length,
  },
  {
    label: "Rows copied out of your Postgres: every page reads and writes its tables",
    value: 0,
  },
];

export const Stats = () => (
  <section>
    <Wrapper className="py-24">
      <Grid className="gap-y-12">
        <Text
          tag="h2"
          variant="textLG"
          className="col-span-12 tracking-tight text-balance lg:col-span-3"
        >
          <TwoTone lead="Live on your database," rest="not on a copy of it." />
        </Text>
        <ul className="col-span-12 grid grid-cols-1 gap-6 sm:grid-cols-3 lg:col-span-9">
          {STATS.map((stat) => (
            <li
              key={stat.label}
              className="bg-muted flex flex-col justify-between gap-y-24 rounded-xl p-6"
            >
              <Text variant="textSM" className="text-muted-foreground max-w-56 text-pretty">
                {stat.label}
              </Text>
              <Text
                variant="displayLG"
                className="text-foreground font-medium tracking-tight tabular-nums"
              >
                {stat.value}
              </Text>
            </li>
          ))}
        </ul>
      </Grid>
    </Wrapper>
  </section>
);
