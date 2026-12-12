"use client";

import type { TaskType } from "@project/contracts";
import type { Column } from "./types";
import type { Task } from "../tasks/types";
import { initials, prettyDate } from "../../lib/format";

const taskTypeLabels: Record<TaskType, string> = {
  FEATURE: "Feature",
  BUG: "Bug",
  CHORE: "Chore",
  DOCS: "Docs",
  SPIKE: "Spike",
};

type ProjectBoardProps = {
  columns: Column[];
  allColumns: Column[];
  canEdit: boolean;
  draggedTask: Task | null;
  overdueTaskIds: ReadonlySet<string>;
  hasActiveFilters: boolean;
  onDragStart: (task: Task) => void;
  onDragEnd: () => void;
  onMove: (task: Task, column: Column, position?: number) => void;
  onOpenTask: (task: Task) => void;
  onAddTask: () => void;
  onAddColumn: () => void;
  onRenameColumn: (column: Column) => void;
  onReorderColumn: (column: Column, direction: -1 | 1) => void;
  onDeleteColumn: (column: Column) => void;
};

export function ProjectBoard({
  columns,
  allColumns,
  canEdit,
  draggedTask,
  overdueTaskIds,
  hasActiveFilters,
  onDragStart,
  onDragEnd,
  onMove,
  onOpenTask,
  onAddTask,
  onAddColumn,
  onRenameColumn,
  onReorderColumn,
  onDeleteColumn,
}: ProjectBoardProps) {
  return (
    <div className="board-scroll">
      <div className="board-grid">
        {columns.map((column) => (
          <section key={column.id} className="board-column" aria-label={`${column.name}, ${column.tasks.length} tasks`}>
            <div className="column-heading">
              <span className={`column-dot dot-${column.name.toLowerCase().replace(/\s+/g, "-")}`} />
              <h2>{column.name}</h2>
              <span className="column-count">{column.tasks.length}</span>
              {canEdit && (
                <div className="column-more-actions">
                  <button className="column-more" aria-label={`Rename ${column.name}`} onClick={() => onRenameColumn(column)}>✎</button>
                  <button className="column-more" aria-label={`Move ${column.name} left`} onClick={() => onReorderColumn(column, -1)}>‹</button>
                  <button className="column-more" aria-label={`Move ${column.name} right`} onClick={() => onReorderColumn(column, 1)}>›</button>
                  <button className="column-more" aria-label={`Delete ${column.name}`} onClick={() => onDeleteColumn(column)}>×</button>
                </div>
              )}
            </div>
            <div
              className="task-list"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                if (event.target === event.currentTarget && draggedTask) {
                  onMove(draggedTask, column);
                  onDragEnd();
                }
              }}
            >
              {column.tasks.map((task) => (
                <article
                  className={`task-card ${draggedTask?.id === task.id ? "is-dragging" : ""}`}
                  key={task.id}
                  tabIndex={0}
                  draggable={canEdit}
                  onDragStart={(event) => {
                    onDragStart(task);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", task.id);
                  }}
                  onDragEnd={onDragEnd}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const position = allColumns.find((item) => item.id === column.id)?.tasks.findIndex((item) => item.id === task.id) ?? 0;
                    if (draggedTask && draggedTask.id !== task.id) onMove(draggedTask, column, position);
                    onDragEnd();
                  }}
                  onClick={() => onOpenTask(task)}
                  onKeyDown={(event) => {
                    if ((event.key === "Enter" || event.key === " ") && event.target === event.currentTarget) {
                      event.preventDefault();
                      onOpenTask(task);
                    }
                  }}
                >
                  <div className="task-card-top">
                    <span className={`task-type task-type-${task.type.toLowerCase()}`}>{taskTypeLabels[task.type]}</span>
                    <span className={`priority priority-${task.priority.toLowerCase()}`}><i />{task.priority.toLowerCase()}</span>
                    <button className="task-menu" aria-label={`Open ${task.title}`}>···</button>
                  </div>
                  <h3>{task.title}</h3>
                  {task.description && <p className="task-description">{task.description}</p>}
                  {task.acceptanceCriteria && <p className="task-criteria"><b>Done when:</b> {task.acceptanceCriteria}</p>}
                  {task.pullRequestUrl && <a className="task-pr-link" href={task.pullRequestUrl} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>Open pull request / merge request ↗</a>}
                  <div className="task-meta">
                    {task.dueAt
                      ? <span className={overdueTaskIds.has(task.id) ? "due-date due-date-overdue" : "due-date"}>◷ {prettyDate(task.dueAt)}{overdueTaskIds.has(task.id) ? " · overdue" : ""}</span>
                      : <span />}
                    <span className="task-meta-right">
                      {task._count?.comments ? <span className="comment-count">▤ {task._count.comments}</span> : null}
                      {task.assignee && <span className="avatar task-avatar avatar-lavender" title={task.assignee.name}>{initials(task.assignee.name)}</span>}
                    </span>
                  </div>
                  {task.labels?.length ? (
                    <div className="task-labels">
                      {task.labels.map(({ label }) => <span className="task-label" key={label.id} style={{ borderColor: label.color, color: label.color }}>{label.name}</span>)}
                    </div>
                  ) : null}
                  {canEdit && (
                    <div className="card-move-actions" onClick={(event) => event.stopPropagation()}>
                      {allColumns.filter((target) => target.id !== column.id).map((target) => (
                        <button key={target.id} onClick={() => onMove(task, target)} title={`Move to ${target.name}`}>→ {target.name}</button>
                      ))}
                    </div>
                  )}
                </article>
              ))}
              {!column.tasks.length && <div className="column-empty">{hasActiveFilters ? "No matching tasks" : "Nothing here yet"}</div>}
            </div>
            {canEdit && <button className="add-task-inline" onClick={onAddTask}>＋ Add a task</button>}
          </section>
        ))}
        {canEdit && <button className="add-column-button" title="Add a column" onClick={onAddColumn}>＋</button>}
      </div>
    </div>
  );
}
