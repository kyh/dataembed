import { setImmediate as settle } from "node:timers/promises";

import { QueryObserver } from "@tanstack/react-query";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

export const showRead = async (queryClient: QueryClient, queryKey: QueryKey, held = false) => {
  let fetches = 0;
  const waiting: (() => void)[] = [];

  const observer = new QueryObserver(queryClient, {
    queryFn: () => {
      fetches += 1;

      return fetches === 1 || !held
        ? {}
        : // oxlint-disable-next-line promise/avoid-new -- a read the test answers when it chooses
          new Promise((resolve) => {
            waiting.push(() => resolve({}));
          });
    },
    queryKey,
  });

  observer.subscribe(() => null);
  await settle();

  return {
    fetches: () => fetches - 1,
    query: () => queryClient.getQueryCache().find({ exact: true, queryKey }),
    release: async () => {
      for (const answerRead of waiting.splice(0)) {
        answerRead();
      }

      await settle();
    },
  };
};
