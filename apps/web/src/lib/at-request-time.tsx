import { connection } from "next/server";
import { Suspense } from "react";
import type { ReactNode } from "react";

const Rendered = async ({ render }: { render: () => ReactNode }) => {
  await connection();

  return await render();
};

/**
 * Renders what the server's environment decides (the sign-up gate, the sample database, its own
 * URL) at request time. A build prerenders the static shell with the build's environment, which
 * needn't be the server's, and a shell that disagrees with the request fails hydration.
 */
export const AtRequestTime = ({
  children,
  fallback = null,
}: {
  children: () => ReactNode;
  fallback?: ReactNode;
}) => (
  <Suspense fallback={fallback}>
    <Rendered render={children} />
  </Suspense>
);
