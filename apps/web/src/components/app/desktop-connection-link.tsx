"use client";

import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { toast } from "@repo/ui/components/sonner";
import { noop } from "@tanstack/react-query";
import { createAtom } from "@tanstack/react-store";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { desktopBridge } from "@/lib/desktop-bridge";

/**
 * The connection string a `postgres://` link brought, until the connect dialog it opens closes.
 * Held in memory alone: it carries a password, so never in the URL or the browser's storage.
 */
export const pastedConnection = createAtom<string | null>(null);

/**
 * In the app: a `postgres://` link opened on this Mac opens Settings → Data sources with the
 * connect dialog filled from it. The shell keeps the link until a page takes it, so this takes it
 * as the workspace opens (a link that launched the app) and whenever the shell says one arrived.
 * A page that may not connect leaves the link with the shell, for a workspace that may.
 * Renders nothing; in a browser tab, does nothing.
 */
export const DesktopConnectionLink = () => {
  const router = useRouter();
  const workspace = useWorkspaceSlug();
  const mayConnect = useMayCall(["dataSources", "connect"]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the shell's connection-link events, and the link it held before this page listened
  useEffect(() => {
    const bridge = desktopBridge();

    if (bridge === null) {
      return noop;
    }

    const take = async () => {
      const connection = await bridge.takeConnection();

      if (connection === null) {
        return;
      }

      pastedConnection.set(connection);
      router.push(settingsHref(workspace, "data-sources"));
    };

    if (!mayConnect) {
      return bridge.onConnectionLink(() => {
        toast.error(
          "Only workspace owners and admins can connect a database: open the link from a workspace where you're one.",
        );
      });
    }

    void take();

    return bridge.onConnectionLink(() => {
      void take();
    });
  }, [mayConnect, router, workspace]);

  return null;
};
