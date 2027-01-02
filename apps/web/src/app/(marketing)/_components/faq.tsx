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
    answer:
      "Software shaped to how you work, that you can reshape while you use it. Dataembed gives you well-made pieces (maps, timelines, boards, charts, pages, buttons, automations) and you put them together by hand or by asking. What you make is settings on top of your database, not code you have to run and look after.",
    question: "What is tailored software?",
  },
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
    answer: (
      <>
        No. Dataembed works in a browser too, on any computer. The Mac app is the same Dataembed in
        windows of its own, with notifications. It&apos;s also the simplest way to connect a
        database only your Mac can reach, such as one on localhost.{" "}
        <Link href="/docs/desktop-app" className={LINK}>
          About the Mac app
        </Link>
        .
      </>
    ),
    question: "Do I need the Mac app?",
  },
  {
    answer:
      "Postgres, and anything that speaks it: your own server, Supabase, Neon, RDS and the like, over verified TLS. A database only one computer reaches, such as localhost or one behind a VPN, connects through that computer. No database yet? Start on a demo: real public data, such as US power plants, food recalls or rocket launches.",
    question: "Which databases can I connect?",
  },
  {
    answer:
      "Yes. That's one of the views: pick the SQL editor and you get a sidebar with your tables, tabs for the pages you open and a console for reading with SQL. Pick another view and it all steps aside.",
    question: "Can I just browse my tables and write SQL?",
  },
  {
    answer:
      "No. Dataembed queries your tables and inserts, updates and deletes rows, as far as your database role allows. Tables, columns and types stay yours to change, in your own migrations.",
    question: "Will it change my schema?",
  },
  {
    answer:
      "No. Every page and view reads your tables when you open it. Dataembed's own database keeps your pages, views and settings, and an activity log of the changes made through it, whose before and after values power Undo for 90 days. The one exception is the copilot: rows it reads to answer you stay in that thread, which only you can open.",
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
      "Edits run at once and show Undo, and new records are added at once. A delete, or a change to who has access, waits for an owner or admin when an agent or an app asks for it, unless they chose to always allow it. Every change is in the activity log under whoever made it.",
    question: "What stops an agent from breaking things?",
  },
  {
    answer:
      "Your changes, and the pages you build, are yours alone until an owner or admin saves them for everyone. A new view that an owner or admin adds to a table is everyone's at once. Invite teammates as members to edit records or as viewers to look.",
    question: "Who sees what I make?",
  },
];

/** The questions people ask before they connect a database, one disclosure each. */
export const Faq = () => (
  <section id="faq">
    <Wrapper className="py-24">
      <Grid className="gap-y-12">
        <Text tag="h2" variant="displaySM" className="col-span-12 text-balance lg:col-span-4">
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
                <div className="px-5 pb-5">
                  <Text variant="textSM" tone="muted" className="max-w-2xl text-pretty">
                    {item.answer}
                  </Text>
                </div>
              </details>
            </li>
          ))}
        </ul>
      </Grid>
    </Wrapper>
  </section>
);
