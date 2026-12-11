import { z } from "zod";

export const memberRoleSchema = z.enum(["OWNER", "ADMIN", "MEMBER", "VIEWER"]);
export const taskPrioritySchema = z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]);
export const taskTypeSchema = z.enum(["FEATURE", "BUG", "CHORE", "DOCS", "SPIKE"]);
const webUrlSchema = z.string().url().refine((value) => /^https?:\/\//i.test(value), "Use an HTTP or HTTPS URL.");

export const taskWriteSchema = z.object({
  title: z.string().trim().min(1).max(180),
  description: z.string().trim().max(5000).default(""),
  type: taskTypeSchema.default("FEATURE"),
  priority: taskPrioritySchema.default("MEDIUM"),
  acceptanceCriteria: z.string().trim().max(2000).default(""),
  pullRequestUrl: webUrlSchema.nullable().optional(),
  dueAt: z.string().datetime().nullable().optional(),
  assigneeId: z.string().nullable().optional(),
  labelIds: z.array(z.string().min(1)).max(10)
    .refine((ids) => new Set(ids).size === ids.length, "Labels must be unique.")
    .default([]),
});

export type MemberRole = z.infer<typeof memberRoleSchema>;
export type TaskPriority = z.infer<typeof taskPrioritySchema>;
export type TaskType = z.infer<typeof taskTypeSchema>;
export type TaskWriteInput = z.infer<typeof taskWriteSchema>;
