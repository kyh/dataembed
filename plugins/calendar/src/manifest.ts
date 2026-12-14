import { fieldRef } from "@repo/contract/field/field-ref";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

const types = ["date", "timestamp"];

export const calendarOptions = z.object({
  dateField: fieldRef({ types }).describe(
    "Date or timestamp that places each record on the calendar",
  ),
});

export const manifest = definePluginManifest({
  category: "views",
  contributes: {
    viewTypes: [
      {
        description: "Records by day, one month at a time. Timestamps use the viewer's time zone.",
        icon: "calendar",
        id: "month",
        options: calendarOptions,
        title: "Calendar",
        when: { fieldTypes: types },
      },
    ],
  },
  description: "Browse a month of records by a date or timestamp and open a record from its day.",
  icon: "calendar",
  id: "calendar",
  name: "Calendar views",
  tier: "default",
});
