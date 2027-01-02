import { Logo } from "@repo/ui/components/logo";
import { CheckIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { noIndex } from "#/lib/page-metadata.ts";

export const metadata: Metadata = {
  description: "Sign in to your Dataembed workspace.",
  robots: noIndex,
  title: "Authentication",
};

const OVERNIGHT = [
  { change: "Globex · stage", value: "Lead" },
  { change: "Initech · owner", value: "Dana" },
  { change: "Umbrella · website", value: "Added" },
];

const CopilotCard = () => (
  <div aria-hidden="true" className="bg-background relative flex w-72 flex-col rounded-xl p-5">
    <span className="text-muted-foreground text-sm">While you were away</span>
    <span className="text-foreground mt-1 text-2xl tracking-tight tabular-nums">
      3 records updated
    </span>
    <ul className="mt-6 flex flex-col gap-3">
      {OVERNIGHT.map((item) => (
        <li key={item.change} className="flex items-center gap-3 text-sm">
          <span className="bg-foreground text-background flex size-5 shrink-0 items-center justify-center rounded-full">
            <CheckIcon className="size-3" />
          </span>
          <span className="text-foreground">{item.change}</span>
          <span className="text-muted-foreground ml-auto">{item.value}</span>
        </li>
      ))}
    </ul>
  </div>
);

const Layout = (props: LayoutProps<"/">) => (
  <div className="grid min-h-svh grid-cols-12 gap-3 p-3">
    <main className="col-span-12 flex items-center justify-center p-6 lg:col-span-5">
      <div className="flex w-full max-w-sm flex-col gap-8">
        <Link href="/" className="text-foreground flex w-fit items-center gap-2">
          <Logo className="size-5" />
          <span className="text-lg leading-none font-medium tracking-tight">Dataembed</span>
        </Link>
        {props.children}
      </div>
    </main>
    <ShaderPanel seed={13} className="col-span-7 hidden lg:flex">
      <CopilotCard />
    </ShaderPanel>
  </div>
);

export default Layout;
