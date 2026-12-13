import { z } from "zod";
import { CONFIG_LIMITS, tooLong } from "../limits";
import { configurableCategorySchema } from "./schema";
import type { UnknownTracker } from "./tracker";

/** An unknown tracker as a verification report holds it (see `UnknownTracker`). */
export const unknownTrackerSchema = z.strictObject({
  id: z.string().max(CONFIG_LIMITS.id, tooLong(CONFIG_LIMITS.id)),
  confidence: z.enum(["confirmed", "suspected"]),
  domain: z.string().nullable(),
  origins: z.array(z.string()),
  cookies: z.array(z.string()),
  storageKeys: z.array(z.string()),
  category: configurableCategorySchema,
  states: z.array(z.enum(["first-visit", "reject"])),
  evidence: z.string(),
  name: z.string().optional(),
  urls: z.array(z.string()).optional(),
}) satisfies z.ZodType<UnknownTracker>;
