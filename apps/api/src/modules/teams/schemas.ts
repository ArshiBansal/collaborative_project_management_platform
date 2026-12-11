import { z } from "zod";

export const teamSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(""),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#8b7ce8"),
});

export const teamMemberSchema = z.object({ userId: z.string().min(1) });
