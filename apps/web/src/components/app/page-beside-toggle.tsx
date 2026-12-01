"use client";

import { BesideToggle } from "#/components/beside/beside-toggle.tsx";

import { useFrame } from "./use-frame.ts";

/** In the `sidebar` frame, the page header's last control: what's beside the page, at its edge. */
export const PageBesideToggle = () =>
  useFrame() === "sidebar" ? (
    <div className="hidden items-center md:flex">
      <BesideToggle />
    </div>
  ) : null;
