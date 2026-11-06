"use client";

import { createContext, use, useCallback, useState } from "react";
import type { ReactNode } from "react";

import { CreateObjectDialog } from "@/components/objects/create-object-dialog";

const OpenCreateObject = createContext<(() => void) | null>(null);

/**
 * The app's "New object" dialog, opened from anywhere in a workspace's pages: the sidebar, and
 * plugin UI through the host (`useHost().createObject`).
 */
export const CreateObjectProvider = ({ children }: { children: ReactNode }) => {
  const [open, setOpen] = useState(false);
  const openDialog = useCallback(() => setOpen(true), []);
  return (
    <OpenCreateObject value={openDialog}>
      {children}
      <CreateObjectDialog open={open} onOpenChange={setOpen} />
    </OpenCreateObject>
  );
};

/** Opens the "New object" dialog; stable for the provider's life. */
export const useCreateObject = (): (() => void) => {
  const open = use(OpenCreateObject);
  if (!open) {
    throw new Error("useCreateObject() renders only inside CreateObjectProvider.");
  }
  return open;
};
