import * as React from "react";

function useLazyRef<T>(fn: () => T): React.RefObject<T> {
  const [value] = React.useState(fn);
  return React.useRef(value);
}

export { useLazyRef };
