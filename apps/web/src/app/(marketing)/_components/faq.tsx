import { PlusIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Text, TwoTone } from "#/components/site/text.tsx";
import { siteConfig } from "#/lib/site-config.ts";

import { Grid } from "./grid.tsx";
import { Wrapper } from "./wrapper.tsx";

const LINK = "text-foreground underline hover:text-muted-foreground duration-200";

const QUESTIONS: { question: string; answer: ReactNode }[] = [
  {
    answer: (
      <>
        Yes. The code is MIT-licensed and on{" "}
        <a href={siteConfig.repository} className={LINK}>
          GitHub
        </a>
        . The hosted app is the supported way to run it today.
      </>
    ),
    question: "Is Dataembed open source?",
  },
  {
    answer:
      "Postgres, and anything that speaks it: your own server, Supabase, Neon, RDS and the like, over verified TLS. A database only one computer reaches, such as localhost or one behind a VPN, connects through that computer. No database yet? Start on a demo: a support desk, an online shop, a sales pipeline or a fund's dealflow.",
    question: "Which databases can I connect?",
  },
  {
    answer:
      "No. Dataembed queries your tables and inserts, updates and deletes rows, as far as your database role allows. Tables, columns and types stay yours to change, in your own migrations.",
    question: "Will it change my schema?",
  },
  {
    answer:
      "No. Every number on a dashboard is read from your tables when you open it. Dataembed's own database keeps your dashboards, views and settings, and an activity log of the changes made through it, whose before and after values power Undo for 90 days.",
    question: "Does it copy my data?",
  },
  {
    answer:
      "Any model the Vercel AI Gateway serves, Claude Opus 5.5 unless your workspace's admins pick another. The rows the copilot reads to answer you go to that model.",
    question: "Which AI model does it use?",
  },
  {
    answer: (
      <>
        Point any MCP client, such as Claude Code, Cursor or ChatGPT, at your workspace and sign in,
        or give it a read, write or admin key. It gets the same tools the copilot has.{" "}
        <Link href="/docs/agents" className={LINK}>
          Connect an agent
        </Link>
        .
      </>
    ),
    question: "Can my own agent use it?",
  },
  {
    answer:
      "Edits run at once and show Undo. A delete, or anything else that can't be undone, waits for a person's approval when an agent or an app asks for it. Every change is in the activity log under whoever made it.",
    question: "What stops an agent from breaking things?",
  },
  {
    answer:
      "Invite teammates as members to edit or as viewers to look. Every page has an Everyone layer and a Just-me layer, so trying something out doesn't change it for the team.",
    question: "Who can see a dashboard?",
  },
];

/** The questions people ask before they connect a database, one disclosure each. */
export const Faq = () => (
  <section id="faq">
    <Wrapper className="py-24">
      <Grid className="gap-y-12">
        <Text
          tag="h2"
          variant="displaySM"
          className="col-span-12 font-medium tracking-tight text-balance lg:col-span-4"
        >
          <TwoTone lead="Questions." rest="Before you connect a database." />
        </Text>
        <ul className="col-span-12 flex flex-col gap-2 lg:col-span-8">
          {QUESTIONS.map((item) => (
            <li key={item.question}>
              <details className="group bg-muted rounded-xl">
                <summary className="text-foreground flex cursor-pointer list-none items-center justify-between gap-4 p-5 [&::-webkit-details-marker]:hidden">
                  {item.question}
                  <PlusIcon
                    aria-hidden="true"
                    className="text-muted-foreground size-4 shrink-0 duration-200 group-open:rotate-45 motion-reduce:transition-none"
                  />
                </summary>
                <Text
                  variant="textSM"
                  className="text-muted-foreground max-w-2xl px-5 pb-5 text-pretty"
                >
                  {item.answer}
                </Text>
              </details>
            </li>
          ))}
        </ul>
      </Grid>
    </Wrapper>
  </section>
);
