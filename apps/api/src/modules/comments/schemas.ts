import { z } from "zod";

export const commentWriteSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  mentionIds: z.array(z.string().min(1)).max(50).default([]),
}).refine((value) => new Set(value.mentionIds).size === value.mentionIds.length, "Mentions must be unique.");
