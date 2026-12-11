import { z } from "zod";

export const projectSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(1000).default(""),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#6366f1"),
  repositoryUrl: z.string().trim().url()
    .refine((value) => /^https?:\/\//i.test(value), "Repository URL must use HTTP or HTTPS.")
    .nullable().optional(),
  techStack: z.array(z.string().trim().min(1).max(40)).max(12)
    .refine((items) => new Set(items.map((item) => item.toLowerCase())).size === items.length, "Technology stack entries must be unique.")
    .default([]),
});
