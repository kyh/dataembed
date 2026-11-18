"use client";

import type { RouteErrorProps } from "@/components/app/route-error";
import { RouteError } from "@/components/app/route-error";

const SettingsError = (props: RouteErrorProps) => <RouteError {...props} withHeader={false} />;

export default SettingsError;
