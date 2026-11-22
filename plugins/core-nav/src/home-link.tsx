"use client";

import { workspacePath } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost } from "@repo/plugin-sdk/app";
import { HouseIcon } from "lucide-react";

export const HomeLink = () => (
  <NavLink href={workspacePath(useHost().slug)}>
    <HouseIcon />
    Home
  </NavLink>
);
