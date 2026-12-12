"use client";

import type { TaskType } from "@project/contracts";
import type { Task } from "./types";
import { prettyDate } from "../../lib/format";

const taskTypeLabels: Record<TaskType, string> = {
  FEATURE: "Feature",
  BUG: "Bug",
  CHORE: "Chore",
  DOCS: "Docs",
  SPIKE: "Spike",
};

export function TaskList({
  tasks,
  loading,
  nextCursor,
  isOverdue,
  onOpenTask,
  onLoadMore,
}: {
  tasks: Task[];
  loading: boolean;
  nextCursor: string | null;
  isOverdue: (task: Task) => boolean;
  onOpenTask: (task: Task) => void;
  onLoadMore: () => void;
}) {
  return (
    <div className="task-table-wrap">
      <table className="task-table">
        <thead><tr><th>Task</th><th>Type</th><th>Status</th><th>Priority</th><th>Assignee</th><th>Due</th><th>Labels</th></tr></thead>
        <tbody>
          {tasks.map((task) => (
            <tr key={task.id} tabIndex={0} onClick={() => onOpenTask(task)} onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onOpenTask(task);
              }
            }}>
              <td><b>{task.title}</b><small>{task.description}</small></td>
              <td><span className={`task-type task-type-${task.type.toLowerCase()}`}>{taskTypeLabels[task.type]}</span></td>
              <td>{task.column?.name ?? "—"}</td>
              <td><span className={`priority priority-${task.priority.toLowerCase()}`}>{task.priority.toLowerCase()}</span></td>
              <td>{task.assignee?.name ?? "Unassigned"}</td>
              <td>{task.dueAt ? <span className={isOverdue(task) ? "due-date due-date-overdue" : "due-date"}>{prettyDate(task.dueAt)}{isOverdue(task) ? " · overdue" : ""}</span> : "—"}</td>
              <td>{task.labels?.map(({ label }) => label.name).join(", ") || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {loading && <p className="muted list-footer" role="status">Loading tasks…</p>}
      {!loading && !tasks.length && <p className="muted list-footer">No tasks match these filters.</p>}
      {nextCursor && <button className="button button-quiet list-footer" disabled={loading} onClick={onLoadMore}>Load more</button>}
    </div>
  );
}
