"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { InboxIcon, UserCheckIcon } from "lucide-react";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/components/sonner";
import { useAppForm } from "@repo/ui/lib/form";

import type { EmailDelivery } from "@repo/contract/email-delivery";
import type {
  ApprovedWaitlistEntry,
  WaitlistApproved,
  WaitlistEntry,
} from "@repo/contract/waitlist/waitlist-schema";
import { waitlistEmailInput } from "@repo/contract/waitlist/waitlist-schema";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { ReadFallback } from "@/components/app/read-fallback";
import { EmptyNote, SettingsTable } from "@/components/settings/settings-table";
import { LocalDate } from "@/components/team/local-date";
import { orpc } from "@/orpc/client";

type Pending = Extract<WaitlistEntry, { status: "pending" }>;

/** Let in, but no email reached them: what to do instead. */
const LET_IN_EMAIL_NOTES = {
  failed: "The email didn't go out. Tell them to sign up with this address.",
  logged: "No email in development: it's in the server's log.",
  off: "This deployment sends no email. Tell them to sign up with this address.",
} as const satisfies Record<Exclude<EmailDelivery, "sent">, string>;

const toastLetIn = ({ entry, outcome }: WaitlistApproved) => {
  switch (outcome.kind) {
    case "already_approved": {
      toast.info(`${entry.email} was let in already`, { description: "Nothing was sent again." });
      return;
    }
    case "approved": {
      const { emailDelivery } = outcome;
      if (emailDelivery === "sent") {
        toast.success(`${entry.email} is let in`, {
          description: "We emailed them a link to sign up.",
        });
        return;
      }
      toast.warning(`${entry.email} is let in`, {
        description: LET_IN_EMAIL_NOTES[emailDelivery],
      });
      return;
    }
    default: {
      throw outcome satisfies never;
    }
  }
};

/** Lets an address in; the answer says whether this call did, and what became of its email. */
const useApprove = () =>
  useMutation(orpc.waitlist.approve.mutationOptions({ onSuccess: toastLetIn }));

const PendingRow = ({ entry }: { entry: Pending }) => {
  const approve = useApprove();
  return (
    <tr className="border-b last:border-0">
      <td className="py-3 pr-3 align-middle">
        <span className="font-medium break-all">{entry.email}</span>
      </td>
      <td className="py-3 pr-3 align-middle whitespace-nowrap">
        <LocalDate value={entry.createdAt} />
      </td>
      <td className="py-3 pr-3 align-middle">
        {entry.signedUp ? <Badge variant="secondary">Has an account</Badge> : null}
      </td>
      <td className="py-3 text-right align-middle">
        <Button
          type="button"
          size="xs"
          loading={approve.isPending}
          onClick={() => approve.mutate({ email: entry.email })}
        >
          Let in<span className="sr-only"> {entry.email}</span>
        </Button>
      </td>
    </tr>
  );
};

const ApprovedRow = ({ entry }: { entry: ApprovedWaitlistEntry }) => (
  <tr className="border-b last:border-0">
    <td className="py-3 pr-3 align-middle">
      <span className="font-medium break-all">{entry.email}</span>
    </td>
    <td className="py-3 pr-3 align-middle whitespace-nowrap">
      <LocalDate value={entry.approvedAt} />
    </td>
    <td className="py-3 pr-3 align-middle">
      {entry.signedUp ? (
        <Badge variant="secondary">Signed up</Badge>
      ) : (
        <span className="text-muted-foreground">Not yet</span>
      )}
    </td>
  </tr>
);

const PENDING_COLUMNS = [
  { label: "Email" },
  { label: "Joined" },
  { label: "Account" },
  { label: "Actions", srOnly: true },
];

const APPROVED_COLUMNS = [{ label: "Email" }, { label: "Let in" }, { label: "Account" }];

/** Lets in an address that isn't waiting: someone asked by other means. */
const LetInForm = () => {
  const approve = useApprove();
  const form = useAppForm({
    defaultValues: { email: "" },
    onSubmit: async ({ value, formApi }) => {
      try {
        await approve.mutateAsync(value);
        formApi.reset();
      } catch {
        // Refused: the mutation's toast says why, and the address stays to try again.
      }
    },
    validators: { onSubmit: waitlistEmailInput },
  });
  return (
    <form
      className="flex items-start gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppField name="email" validators={{ onBlur: waitlistEmailInput.shape.email }}>
        {(field) => (
          <field.TextField
            label="Email to let in"
            labelClassName="sr-only"
            type="email"
            placeholder="name@example.com"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            required
            className="min-w-0 flex-1"
          />
        )}
      </form.AppField>
      <form.AppForm>
        <form.SubmitButton>Let in</form.SubmitButton>
      </form.AppForm>
    </form>
  );
};

/** The waitlist for an operator: who waits, letting them in, and who is in already. */
export const WaitlistTable = () => {
  const waitlist = readStateOf(useQuery(orpc.waitlist.list.queryOptions({ input: {} })));
  if (waitlist.kind !== "ready") {
    return <ReadFallback read={waitlist} loading={<Skeleton className="h-40" />} />;
  }
  const pending: Pending[] = [];
  const approved: ApprovedWaitlistEntry[] = [];
  for (const entry of waitlist.data.entries) {
    if (entry.status === "pending") {
      pending.push(entry);
    } else {
      approved.push(entry);
    }
  }
  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="waitlist-waiting" className="flex flex-col gap-3">
        <h2 id="waitlist-waiting" className="font-medium">
          Waiting ({pending.length})
        </h2>
        {pending.length === 0 ? (
          <EmptyNote icon={InboxIcon}>Nobody is waiting.</EmptyNote>
        ) : (
          <SettingsTable columns={PENDING_COLUMNS}>
            {pending.map((entry) => (
              <PendingRow key={entry.email} entry={entry} />
            ))}
          </SettingsTable>
        )}
      </section>
      <section aria-labelledby="waitlist-let-in" className="flex flex-col gap-3">
        <h2 id="waitlist-let-in" className="font-medium">
          Let in ({approved.length})
        </h2>
        <LetInForm />
        {approved.length === 0 ? (
          <EmptyNote icon={UserCheckIcon}>Nobody is let in yet.</EmptyNote>
        ) : (
          <SettingsTable columns={APPROVED_COLUMNS}>
            {approved.map((entry) => (
              <ApprovedRow key={entry.email} entry={entry} />
            ))}
          </SettingsTable>
        )}
      </section>
    </div>
  );
};
