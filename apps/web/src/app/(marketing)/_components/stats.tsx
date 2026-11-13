import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";

import { Text, TwoTone } from "@/components/site/text";

import { Grid } from "./grid";
import { MEMBER_TOOLS } from "./member-tools";
import { Wrapper } from "./wrapper";

/** Facts the code knows, counted from it where they are counts. */
const STATS = [
  {
    label: "Tools any member's agent can call, in the app or over MCP",
    value: MEMBER_TOOLS.length,
  },
  {
    label: "Plugins the product is built from, on the same API yours get",
    value: BUNDLED_MANIFESTS.length,
  },
  {
    label: "Rows copied out of your Postgres: values live only in its columns",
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
          <TwoTone lead="A CRM on your database," rest="not a copy of it." />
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
