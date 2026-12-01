"use client";

import type { RouteErrorProps } from "#/components/app/route-error.tsx";
import { RouteError } from "#/components/app/route-error.tsx";

const AppError = (props: RouteErrorProps) => <RouteError {...props} withHeader />;

export default AppError;
