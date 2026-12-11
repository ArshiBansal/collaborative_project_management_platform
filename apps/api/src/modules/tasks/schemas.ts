import { z } from "zod";
import { taskTypeSchema, taskWriteSchema } from "@project/contracts";

export const taskSchema = taskWriteSchema.extend({
  columnId: z.string().optional(),
});

export const moveSchema = z.object({
  columnId: z.string(),
  position: z.number().int().min(0),
});

export const labelSchema = z.object({
  name: z.string().trim().min(1).max(40),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#8b7ce8"),
});

export const taskQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  type: taskTypeSchema.optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  assigneeId: z.string().optional(),
  labelId: z.string().optional(),
  due: z.enum(["overdue", "upcoming", "none"]).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
