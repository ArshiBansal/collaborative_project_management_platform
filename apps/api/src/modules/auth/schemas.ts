import { z } from "zod";

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(128),
  projectName: z.string().trim().min(2).max(100).optional(),
  projectDescription: z.string().trim().max(1000).default(""),
  invitationToken: z.string().min(20).max(200).optional(),
}).refine(
  ({ projectName, invitationToken }) => Boolean(projectName || invitationToken),
  { message: "Provide a project name or invitation token.", path: ["projectName"] },
);

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(20).max(200),
});
