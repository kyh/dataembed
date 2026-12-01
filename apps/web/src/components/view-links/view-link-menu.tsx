"use client";

import type { View } from "@repo/contract/view/view-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { DropdownMenuItem } from "@repo/ui/components/dropdown-menu";
import { GlobeIcon, LinkIcon } from "lucide-react";
import { useState } from "react";

import { PublishViewLinkDialog } from "./publish-view-link-dialog.tsx";
import { ViewLinkList } from "./view-link-list.tsx";

type Opened = "links" | "publish" | null;

/** A view's menu items for its public links, admins only, and the dialogs they open. */
export const useViewLinkMenu = (objectId: string, view: Pick<View, "id" | "name">) => {
  const mayPublish = useMayCall(["viewLinks", "publish"]);
  const [opened, setOpened] = useState<Opened>(null);

  const items = mayPublish ? (
    <>
      <DropdownMenuItem
        onClick={() => {
          setOpened("publish");
        }}
      >
        <GlobeIcon />
        Publish link
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={() => {
          setOpened("links");
        }}
      >
        <LinkIcon />
        Public links
      </DropdownMenuItem>
    </>
  ) : null;

  const close = () => {
    setOpened(null);
  };

  const dialogs = (
    <>
      {opened === "publish" ? (
        <PublishViewLinkDialog objectId={objectId} view={view} onClose={close} />
      ) : null}
      <Dialog
        open={opened === "links"}
        onOpenChange={(open) => {
          if (!open) {
            close();
          }
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Public links to “{view.name}”</DialogTitle>
            <DialogDescription>
              Read-only pages of this view anyone with the link can open.
            </DialogDescription>
          </DialogHeader>
          {opened === "links" ? <ViewLinkList view={view.id} /> : null}
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="ghost" />}>Close</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );

  return { dialogs, items };
};
