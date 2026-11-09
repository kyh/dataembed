"use client";

import { createContext, use } from "react";

import type { PeekedRecord } from "./record-peek-stack";

/** Apart from the sheet, so what opens records (a frame panel) needn't load it. */
export const RecordPeekContext = createContext<((record: PeekedRecord) => void) | null>(null);

/** For what opens a record without a link (a frame's openRecord). Null outside the provider. */
export const useRecordPeek = () => use(RecordPeekContext);
