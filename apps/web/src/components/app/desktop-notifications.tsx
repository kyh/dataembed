"use client";

import { runInOrder } from "@repo/contract/run-in-order";
import { useMayCall } from "@repo/plugin-sdk/app";
import { DropdownMenuCheckboxItem } from "@repo/ui/components/dropdown-menu";
import { useStored } from "@repo/ui/hooks/use-stored";
import { storedValue } from "@repo/ui/lib/stored";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellIcon } from "lucide-react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { desktopBridge } from "#/lib/desktop-bridge.ts";
import type { DesktopNotice } from "#/lib/desktop-bridge.ts";
import { orpc } from "#/orpc/client.ts";

import { approvalNotice, endedRuns, freshSince, runNotice } from "./desktop-notices.ts";

const LOOK_MS = 30_000;

const notificationsOn = storedValue({
  keyOf: () => "dataembed:desktop-notifications",
  onServer: false,
  parse: (text) => text !== "off",
  scope: "browser",
  text: (on) => (on ? null : "off"),
})();

const lookKey = (workspace: string, what: "approvals" | "runs") =>
  ["desktop-notifications", workspace, what] as const;

const tell = async (notices: readonly DesktopNotice[]) => {
  const bridge = desktopBridge();

  await runInOrder(notices, async (notice) => {
    await bridge?.notify(notice);
  });
};

/**
 * In the app, while notifications are on here: every half minute, even with the window in the
 * background, the approvals waiting (for an owner or admin) and the automation runs that ended,
 * each new one a native notification. The shell shows one only while no window of the app has
 * the focus, and each once however many windows ask. Renders nothing; in a browser tab, does
 * nothing.
 */
export const DesktopNotifications = () => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const on = useStored(notificationsOn) && desktopBridge() !== null;
  const decides = useMayCall(["approvals", "approve"]);

  const look = {
    refetchInterval: LOOK_MS,
    refetchIntervalInBackground: true,
    retry: false,
    staleTime: 0,
  } as const;

  useQuery({
    ...look,
    enabled: on && decides,
    queryFn: async () => {
      const key = lookKey(workspace, "approvals");
      const { approvals } = await orpc.approvals.list.call({ status: "pending", workspace });
      const known = queryClient.getQueryData<string[]>(key);
      await tell(
        freshSince(known, approvals).map((approval) => approvalNotice(workspace, approval)),
      );

      return approvals.map((approval) => approval.id);
    },
    queryKey: lookKey(workspace, "approvals"),
  });

  useQuery({
    ...look,
    enabled: on,
    queryFn: async () => {
      const key = lookKey(workspace, "runs");
      const { jobs } = await orpc.jobs.list.call({ workspace });
      const runs = endedRuns(jobs);
      const known = queryClient.getQueryData<string[]>(key);
      await tell(freshSince(known, runs).map((run) => runNotice(workspace, run)));

      return runs.map((run) => run.id);
    },
    queryKey: lookKey(workspace, "runs"),
  });

  return null;
};

/** The user menu's switch, kept in this app alone and shared by its windows. Nothing in a browser tab. */
export const DesktopNotificationsToggle = () => {
  const on = useStored(notificationsOn);

  if (desktopBridge() === null) {
    return null;
  }

  return (
    <DropdownMenuCheckboxItem
      checked={on}
      onCheckedChange={(checked) => {
        notificationsOn.update(() => checked);
      }}
    >
      <BellIcon />
      Notifications
    </DropdownMenuCheckboxItem>
  );
};
