import { setImmediate as settle } from "node:timers/promises";

import { noop, QueryObserver } from "@tanstack/react-query";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

export const showRead = async (queryClient: QueryClient, queryKey: QueryKey, held = false) => {
  let fetches = 0;
  const waiting: PromiseWithResolvers<object>[] = [];

  const observer = new QueryObserver(queryClient, {
    queryFn: async () => {
      fetches += 1;

      if (fetches === 1 || !held) {
        return {};
      }

      const read = Promise.withResolvers<object>();
      waiting.push(read);

      return await read.promise;
    },
    queryKey,
  });

  observer.subscribe(noop);
  await settle();

  return {
    fetches: () => fetches - 1,
    query: () => queryClient.getQueryCache().find({ exact: true, queryKey }),
    release: async () => {
      for (const read of waiting.splice(0)) {
        read.resolve({});
      }

      await settle();
    },
  };
};
