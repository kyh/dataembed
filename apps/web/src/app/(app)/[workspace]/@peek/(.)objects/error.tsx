"use client";

import type { RouteErrorProps } from "@/components/app/route-error";
import { RouteError } from "@/components/app/route-error";

// Inside the peek's sheet, which has no page header.
const PeekError = (props: RouteErrorProps) => <RouteError {...props} withHeader={false} />;

export default PeekError;
