"use client";

import { HouseIcon } from "lucide-react";

import { workspacePath } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost } from "@repo/plugin-sdk/app";

/** The workspace's home page. */
export const HomeLink = () => (
  <NavLink href={workspacePath(useHost().slug)}>
    <HouseIcon />
    Home
  </NavLink>
);
