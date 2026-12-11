import type { Task } from "../tasks/types";

export type Column = { id: string; name: string; position: number; tasks: Task[] };
