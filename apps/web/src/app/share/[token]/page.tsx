import type { Metadata } from "next";
import { Suspense } from "react";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { Skeleton } from "@repo/ui/components/skeleton";

import { formatCount, pluralNoun } from "@repo/contract/text";
import { clientAddressOf } from "@repo/service/auth/auth";
import type { SharedView } from "@repo/service/view-link/view-links";
import { readViewLink, viewLinkCookieName } from "@repo/service/view-link/view-links";
import { noIndex } from "@/lib/page-metadata";

import { sharedCellText } from "./_components/shared-cell";
import { UnlockForm } from "./_components/unlock-form";

export const metadata: Metadata = {
  referrer: "no-referrer",
  robots: noIndex,
  title: "Shared view",
};

const Notice = ({ children, title }: { children: string; title: string }) => (
  <div className="mx-auto grid max-w-md gap-2 py-24 text-center">
    <h1 className="text-xl font-semibold">{title}</h1>
    <p className="text-sm text-muted-foreground">{children}</p>
  </div>
);

const SharedTable = ({ shown }: { shown: Extract<SharedView, { kind: "open" }> }) => (
  <div className="grid gap-4">
    <header className="grid gap-1">
      <h1 className="text-xl font-semibold">{shown.name}</h1>
      {shown.description === null ? null : (
        <p className="text-sm text-muted-foreground">{shown.description}</p>
      )}
      <p className="text-xs text-muted-foreground">
        {shown.truncated ? "The first " : ""}
        {formatCount(shown.rows.length)} {pluralNoun(shown.rows.length, "record")}, read just now.
      </p>
    </header>
    {shown.rows.length === 0 ? (
      <p className="rounded-md border p-8 text-center text-sm text-muted-foreground">
        No records to show.
      </p>
    ) : (
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              {shown.fields.map((field) => (
                <th key={field.id} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                  {field.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.rows.map((row, index) => (
              <tr key={index} className="border-t">
                {shown.fields.map((field) => (
                  <td key={field.id} className="max-w-80 truncate px-3 py-1.5">
                    {sharedCellText(field, row[field.id], shown.referenceLabels)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </div>
);

const Shared = async ({ params }: Pick<PageProps<"/share/[token]">, "params">) => {
  const { token } = await params;
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers(), connection()]);
  const cookieName = viewLinkCookieName(token);

  const shown = await readViewLink({
    client: clientAddressOf(requestHeaders) ?? "unknown",
    proof: cookieStore.get(cookieName)?.value ?? null,
    token,
  });

  switch (shown.kind) {
    case "gone": {
      return (
        <Notice title="This link isn't available">
          It may have expired or been turned off. Ask whoever shared it for a new one.
        </Notice>
      );
    }

    case "limited": {
      return (
        <Notice title="Too many visits">
          This address opened shared pages too often. Wait a minute and reload.
        </Notice>
      );
    }

    case "locked": {
      return (
        <div className="mx-auto w-full max-w-sm py-24">
          <UnlockForm cookieName={cookieName} name={shown.name} token={token} />
        </div>
      );
    }

    case "open": {
      return <SharedTable shown={shown} />;
    }

    default: {
      return shown satisfies never;
    }
  }
};

const SharedSkeleton = () => (
  <div className="grid gap-4">
    <Skeleton className="h-7 w-64" />
    <Skeleton className="h-4 w-40" />
    <Skeleton className="h-64 w-full" />
  </div>
);

const Page = ({ params }: PageProps<"/share/[token]">) => (
  <main className="mx-auto w-full max-w-6xl px-4 py-8">
    <Suspense fallback={<SharedSkeleton />}>
      <Shared params={params} />
    </Suspense>
  </main>
);

export default Page;
