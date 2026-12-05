"use client";

import type { Automation } from "@repo/contract/automation/automation-schema";
import type { Job } from "@repo/contract/job/job-schema";
import { pluralize } from "@repo/contract/text";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { PlusIcon, WorkflowIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { CopyButton } from "#/components/app/code-snippet.tsx";
import { TimeAgo } from "#/components/app/time-ago.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { AutomationDialog } from "#/components/automations/automation-dialog.tsx";
import { automationTriggerSummary } from "#/components/automations/automation-trigger-summary.ts";
import { EmptyNote, SettingsTable } from "#/components/settings/settings-table.tsx";
import { orpc } from "#/orpc/client.ts";

const RUN_STATUS_LABELS = {
  cancelled: "Cancelled",
  done: "Done",
  failed: "Failed",
  outOfBudget: "Out of budget",
  running: "Running",
  stopping: "Stopping",
} as const satisfies Record<Job["status"], string>;

const STATUS_LABELS = {
  active: "Active",
  maker_left: "Maker left",
  paused: "Paused",
} as const satisfies Record<Automation["status"], string>;

const LastRun = ({ run }: { run: Job | null }) => {
  if (run === null) {
    return <span className="text-muted-foreground">Never</span>;
  }

  const failed = run.status === "failed" || run.status === "outOfBudget";

  return (
    <div className="flex flex-col">
      <span className={cn(failed && "text-destructive")}>{RUN_STATUS_LABELS[run.status]}</span>
      <TimeAgo
        value={"endedAt" in run ? run.endedAt : run.createdAt}
        className="text-xs whitespace-nowrap text-muted-foreground"
      />
    </div>
  );
};

const TriggerCell = ({ automation }: { automation: Automation }) => {
  const { trigger } = automation;

  return (
    <div className="flex flex-col gap-1">
      <span>{automationTriggerSummary(trigger)}</span>
      {trigger.kind === "webhook" ? (
        <span className="flex min-w-0 items-center gap-1">
          <code className="max-w-64 truncate font-mono text-xs text-muted-foreground">
            {trigger.url}
          </code>
          <CopyButton label={`Copy ${automation.name}’s webhook URL`} value={trigger.url} />
        </span>
      ) : null}
      {automation.queued > 0 ? (
        <span className="text-xs text-muted-foreground">
          {pluralize(automation.queued, "change")} waiting
        </span>
      ) : null}
    </div>
  );
};

const AutomationRow = ({
  automation,
  onDelete,
  onEdit,
}: {
  automation: Automation;
  onDelete: () => void;
  onEdit: () => void;
}) => {
  const workspace = useWorkspaceSlug();

  const pause = useMutation(
    orpc.automations.pause.mutationOptions({
      onSuccess: ({ automation: paused }) => {
        toast.success(`“${paused.name}” paused`);
      },
    }),
  );

  const resume = useMutation(
    orpc.automations.resume.mutationOptions({
      onSuccess: ({ automation: resumed }) => {
        toast.success(`“${resumed.name}” resumed`);
      },
    }),
  );

  const input = { automationId: automation.id, workspace };
  const active = automation.status === "active";

  const toggle = {
    active: { label: "Pause", mutation: pause },
    maker_left: null,
    paused: { label: "Resume", mutation: resume },
  }[automation.status];

  return (
    <tr className={cn("border-b last:border-0", !active && "text-muted-foreground")}>
      <td className="py-3 pr-3 align-top">
        <div className="flex flex-col gap-1">
          <span className="font-medium text-foreground">{automation.name}</span>
          {automation.mcpServers.length > 0 ? (
            <span className="text-xs text-muted-foreground">
              Uses {automation.mcpServers.map((server) => server.name).join(", ")}
            </span>
          ) : null}
        </div>
      </td>
      <td className="py-3 pr-3 align-top">
        <TriggerCell automation={automation} />
      </td>
      <td className="py-3 pr-3 align-top">
        <Badge variant={active ? "default" : "secondary"}>{STATUS_LABELS[automation.status]}</Badge>
      </td>
      <td className="py-3 pr-3 align-top">{automation.owner ?? "A former member"}</td>
      <td className="py-3 pr-3 align-top">
        <LastRun run={automation.lastRun} />
      </td>
      <td className="py-3 text-right align-top">
        {automation.canEdit ? (
          <div className="flex justify-end gap-1">
            <Button type="button" variant="ghost" size="xs" onClick={onEdit}>
              Edit<span className="sr-only"> {automation.name}</span>
            </Button>
            {toggle === null ? null : (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={pause.isPending || resume.isPending}
                onClick={() => {
                  toggle.mutation.mutate(input);
                }}
              >
                {toggle.label}
                <span className="sr-only"> {automation.name}</span>
              </Button>
            )}
            <Button type="button" variant="ghost" size="xs" onClick={onDelete}>
              Delete<span className="sr-only"> {automation.name}</span>
            </Button>
          </div>
        ) : null}
      </td>
    </tr>
  );
};

const AUTOMATION_COLUMNS = [
  { label: "Automation" },
  { label: "Trigger" },
  { label: "Status" },
  { label: "Maker" },
  { label: "Last run" },
  { label: "Actions", srOnly: true },
];

/** The workspace's automations: what wakes each, whose it is, how its last run went. */
export const AutomationList = () => {
  const workspace = useWorkspaceSlug();
  const [opened, setOpened] = useState<{ automation?: Automation } | null>(null);
  const { data } = useSuspenseQuery(orpc.automations.list.queryOptions({ input: { workspace } }));

  const remove = useMutation(
    orpc.automations.delete.mutationOptions({
      onSuccess: () => {
        toast.success("Automation deleted");
      },
    }),
  );

  const confirmDelete = (automation: Automation) => {
    alertDialog.open(`Delete “${automation.name}”?`, {
      action: {
        label: "Delete",
        onClick: async () => {
          await remove.mutateAsync({ automationId: automation.id, workspace });
        },
        variant: "destructive",
      },
      description:
        automation.trigger.kind === "webhook"
          ? "It stops running for good, and its webhook stops answering. A run under way finishes; what its runs changed is kept."
          : "It stops running for good. A run under way finishes; what its runs changed is kept.",
    });
  };

  const { automations } = data;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          onClick={() => {
            setOpened({});
          }}
        >
          <PlusIcon />
          New automation
        </Button>
      </div>
      {automations.length === 0 ? (
        <EmptyNote icon={WorkflowIcon}>
          No automations yet. Give the agent a prompt to run when records change, on a schedule, or
          when another service calls its webhook.
        </EmptyNote>
      ) : (
        <SettingsTable columns={AUTOMATION_COLUMNS}>
          {automations.map((automation) => (
            <AutomationRow
              key={automation.id}
              automation={automation}
              onDelete={() => {
                confirmDelete(automation);
              }}
              onEdit={() => {
                setOpened({ automation });
              }}
            />
          ))}
        </SettingsTable>
      )}
      {opened === null ? null : (
        <AutomationDialog
          key={opened.automation?.id ?? "new"}
          editing={opened.automation}
          open
          onOpenChange={(open) => {
            if (!open) {
              setOpened(null);
            }
          }}
        />
      )}
    </div>
  );
};
