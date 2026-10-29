"use client";

import type { RouteErrorProps } from "@/components/app/route-error";
import { RouteError } from "@/components/app/route-error";

// Under the settings layout, which keeps its header and section nav.
const SettingsError = (props: RouteErrorProps) => <RouteError {...props} withHeader={false} />;

export default SettingsError;
