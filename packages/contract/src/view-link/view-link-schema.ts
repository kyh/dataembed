import { z } from "zod";

import { objectRefSchema } from "../object/object-ref.ts";
import { viewRefInput } from "../view/view-schema.ts";

export const MIN_VIEW_LINK_ROWS = 100;
export const MAX_VIEW_LINK_ROWS = 10_000;
export const DEFAULT_VIEW_LINK_ROWS = 1000;

const VIEW_LINK_EXPIRIES = [1, 7, 30] as const;

export const MIN_VIEW_LINK_PASSWORD = 8;

const viewLinkPasswordSchema = z
  .string()
  .min(MIN_VIEW_LINK_PASSWORD)
  .max(128)
  .meta({ writeOnly: true })
  .describe("Asked of whoever opens the link; never shown again");

export const publishViewLinkInput = viewRefInput.extend({
  applyFilters: z
    .boolean()
    .default(true)
    .describe("Show only the records the view's filters match (false: every record)"),
  description: z.string().trim().max(500).optional().describe("Shown under the page's title"),
  expiresInDays: z
    .union(VIEW_LINK_EXPIRIES.map((days) => z.literal(days)))
    .nullable()
    .default(7)
    .describe("1, 7 or 30 days; null: until revoked"),
  name: z.string().trim().min(1).max(80).describe("Shown as the page's title"),
  password: viewLinkPasswordSchema.optional(),
  rowLimit: z
    .number()
    .int()
    .min(MIN_VIEW_LINK_ROWS)
    .max(MAX_VIEW_LINK_ROWS)
    .default(DEFAULT_VIEW_LINK_ROWS)
    .describe("The most records the page shows"),
});

export type PublishViewLinkInput = z.infer<typeof publishViewLinkInput>;

export const listViewLinksInput = z.object({
  object: objectRefSchema.optional().describe("Only links to this object's views"),
  view: z.uuid().optional().describe("Only links to this view"),
});

export const viewLinkRefInput = z.object({ viewLinkId: z.uuid().describe("The link's id") });

const viewLinkFields = {
  applyFilters: z.boolean(),
  createdAt: z.string(),
  createdByName: z.string().nullable(),
  description: z.string().nullable(),
  hasPassword: z.boolean(),
  id: z.string(),
  name: z.string(),
  objectId: z.string(),
  rowLimit: z.number().int(),
  url: z.string().describe("The public page: anyone with it can read the records it shows"),
  viewId: z.string(),
  viewName: z.string(),
};

/** Derived on every read from the clock and the publisher's standing: never stored. */
export const viewLinkSchema = z.discriminatedUnion("status", [
  z.object({ ...viewLinkFields, expiresAt: z.string().nullable(), status: z.literal("active") }),
  z.object({ ...viewLinkFields, expiresAt: z.string(), status: z.literal("expired") }),
  z.object({ ...viewLinkFields, revokedAt: z.string(), status: z.literal("revoked") }),
  z.object({
    ...viewLinkFields,
    reason: z.literal("publisher_left").describe("Its publisher is no longer an admin here"),
    status: z.literal("dead"),
  }),
]);

export type ViewLink = z.infer<typeof viewLinkSchema>;

export const unlockViewLinkInput = z.object({
  password: z.string().min(1).max(128),
  token: z.string().min(1).max(200),
});

/** Path of the public page a link opens. */
export const viewLinkPath = (token: string) => `/share/${token}`;
