import { memo } from "react";
import type { ReactNode } from "react";

/**
 * `React.memo` for a generic component: the memoized one keeps the component's type parameters,
 * which `React.memo`'s own signature erases.
 */
export const memoGeneric: <Props extends object>(
  component: (props: Props) => ReactNode,
  isSame?: (previous: Readonly<Props>, next: Readonly<Props>) => boolean,
) => (props: Props) => ReactNode = memo;
