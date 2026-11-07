/**
 * Just enough of a browser for `react-dom/client` under node:test, for what a server render never
 * runs: effects, `<Activity>`, error boundaries. Elements keep nothing, so a test reads what a
 * component hands it, not markup. It must load first: React DOM and TanStack Query look for
 * `window` as they load (`client-render.ts` imports it in that order).
 */
import * as React from "react";

const noop = () => null;

const hostNode = (nodeType: number, tagName: string) => ({
  addEventListener: noop,
  appendChild: noop,
  insertBefore: noop,
  namespaceURI: "http://www.w3.org/1999/xhtml",
  nodeName: tagName,
  nodeType,
  removeAttribute: noop,
  removeChild: noop,
  removeEventListener: noop,
  setAttribute: noop,
  style: { removeProperty: noop, setProperty: noop },
  tagName,
});

const window = {
  HTMLIFrameElement: noop,
  addEventListener: noop,
  location: { origin: "http://localhost" },
  matchMedia: () => ({ addEventListener: noop, matches: true, removeEventListener: noop }),
  removeEventListener: noop,
};

const document = { ...hostNode(9, "#document"), activeElement: null, defaultView: window };

const ownedNode = (nodeType: number, tagName: string) => ({
  ...hostNode(nodeType, tagName),
  ownerDocument: document,
});

Object.assign(document, {
  createElement: (tagName: string) => ownedNode(1, tagName.toUpperCase()),
  createTextNode: () => ownedNode(3, "#text"),
  head: ownedNode(1, "HEAD"),
});
Object.assign(window, { document });

// tsx reads `apps/web`'s tsconfig, whose `include` leaves `@repo/ui` on the classic JSX runtime.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, React, document, window });
