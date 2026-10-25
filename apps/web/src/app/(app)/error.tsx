"use client";

import type { RouteErrorProps } from "@/components/app/route-error";
import { RouteError } from "@/components/app/route-error";

// Pages read their prefetched data with suspense queries, so a failed read (an unknown slug or
// id) lands here, inside the app shell.
const AppError = (props: RouteErrorProps) => <RouteError {...props} withHeader />;

export default AppError;
