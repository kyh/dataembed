"use client";

import { createContext, use } from "react";

import type { PeekedRecord } from "./record-peek-stack";

/**
 * Opens a record in the peek: from the page it starts over, from inside the sheet it pushes. Apart
 * from the sheet, so what opens records (a frame panel) needn't load it.
 */
export const RecordPeekContext = createContext<((record: PeekedRecord) => void) | null>(null);

/**
 * Opens a record in the peek, as a plain click on its link does (`RecordPeekLink`): for what opens
 * a record without a link, a frame's openRecord. Null outside the peek's provider.
 */
export const useRecordPeek = () => use(RecordPeekContext);
