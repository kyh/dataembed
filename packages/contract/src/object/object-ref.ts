import { z } from "zod";

export const objectRefSchema = z.string().trim().min(1).max(100).describe("Object slug or id");
