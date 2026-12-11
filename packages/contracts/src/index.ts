import { z } from "zod";

export const memberRoleSchema = z.enum(["OWNER", "ADMIN", "MEMBER", "VIEWER"]);
export const taskPrioritySchema = z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]);

export const taskWriteSchema = z.object({
  title: z.string().trim().min(1).max(180),
  description: z.string().trim().max(5000).default(""),
  priority: taskPrioritySchema.default("MEDIUM"),
  dueAt: z.string().datetime().nullable().optional(),
  assigneeId: z.string().nullable().optional(),
  labelIds: z.array(z.string().min(1)).max(10)
    .refine((ids) => new Set(ids).size === ids.length, "Labels must be unique.")
    .default([]),
});

export type MemberRole = z.infer<typeof memberRoleSchema>;
export type TaskPriority = z.infer<typeof taskPrioritySchema>;
export type TaskWriteInput = z.infer<typeof taskWriteSchema>;
