import { z } from "zod";

export const boardSchema = z.object({ name: z.string().trim().min(2).max(100) });
export const columnSchema = z.object({ name: z.string().trim().min(1).max(60) });
export const columnOrderSchema = z.object({
  columnIds: z.array(z.string().min(1)).min(1).max(20),
}).refine((value) => new Set(value.columnIds).size === value.columnIds.length, "Column IDs must be unique.");
