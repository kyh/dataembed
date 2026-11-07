/**
 * What every declared contribution shares, and how a contribution's UI is bound in the app.
 * Options live on the kinds that take them (panels, view types), each with its own rule.
 */
import type { ComponentType } from "react";

import type { IconName } from "@repo/contract/icon";

export interface ContributionBase {
  description?: string;
  icon: IconName;
  /** Local id; the full id follows `contributionId`. */
  id: string;
  title: string;
}

/** UI rendered with the page. `$$typeof` is what keeps out `lazy`, whose type passes for a component. */
export interface EagerBinding<P> {
  readonly Component: ComponentType<P> & { readonly $$typeof?: never };
}

/** A binding's UI: rendered with the page (core tier), or loaded on first render (heavy optional UI). */
export type ComponentBinding<P> =
  | EagerBinding<P>
  | { readonly load: () => Promise<ComponentType<P>> };
