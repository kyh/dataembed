"use client";

import type { RouteErrorProps } from "#/components/app/route-error.tsx";
import { RouteError } from "#/components/app/route-error.tsx";

const SettingsError = (props: RouteErrorProps) => <RouteError {...props} withHeader={false} />;

export default SettingsError;
