import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import type { ReactNode } from "react";

const nowhere = () => null;

const ROUTER: AppRouterInstance = {
  back: () => {
    nowhere();
  },
  bfcacheId: "test",
  forward: () => {
    nowhere();
  },
  prefetch: () => {
    nowhere();
  },
  push: () => {
    nowhere();
  },
  refresh: () => {
    nowhere();
  },
  replace: () => {
    nowhere();
  },
};

const NO_SEARCH = new URLSearchParams();

/**
 * Stands in for Next's app router, which isn't mounted under node:test: `useRouter` throws without
 * one, and `useSearchParams` reads none. Every navigation goes nowhere.
 */
export const TestRouter = ({ children }: { children: ReactNode }) => (
  <AppRouterContext value={ROUTER}>
    <SearchParamsContext value={NO_SEARCH}>{children}</SearchParamsContext>
  </AppRouterContext>
);
