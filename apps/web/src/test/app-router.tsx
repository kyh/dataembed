import type { ReactNode } from "react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

const nowhere = () => null;

const ROUTER: AppRouterInstance = {
  back: nowhere,
  bfcacheId: "test",
  forward: nowhere,
  prefetch: nowhere,
  push: nowhere,
  refresh: nowhere,
  replace: nowhere,
};

/**
 * Stands in for Next's app router, which isn't mounted under node:test: `useRouter` throws without
 * one. Every navigation goes nowhere.
 */
export const TestRouter = ({ children }: { children: ReactNode }) => (
  <AppRouterContext value={ROUTER}>{children}</AppRouterContext>
);
