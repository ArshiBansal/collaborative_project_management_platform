import type { User } from "../auth/types";
import type { TaskPriority, TaskType } from "@project/contracts";

export type { TaskPriority, TaskType } from "@project/contracts";

export type Label = { id: string; name: string; color: string };
export type Task = {
  id: string;
  title: string;
  description: string;
  type: TaskType;
  priority: TaskPriority;
  acceptanceCriteria: string;
  pullRequestUrl: string | null;
  dueAt: string | null;
  columnId: string;
  column?: { id: string; name: string };
  assignee?: { id: string; name: string } | null;
  labels?: { label: Label }[];
  _count?: { comments: number };
};
export type Comment = {
  id: string;
  body: string;
  createdAt: string;
  updatedAt?: string;
  author: { id: string; name: string };
  mentions?: { user: Pick<User, "id" | "name"> }[];
};
export type Attachment = {
  id: string;
  name: string;
  contentType: string;
  size: number;
  createdAt: string;
};
