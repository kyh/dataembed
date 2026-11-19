"use client";

import type { RouteErrorProps } from "@/components/app/route-error";
import { RouteError } from "@/components/app/route-error";

const AppError = (props: RouteErrorProps) => <RouteError {...props} withHeader />;

export default AppError;
