import type { TaskPriority } from "@project/contracts";

export function PriorityBadge({
  priority,
  indicator = false,
}: {
  priority: TaskPriority;
  indicator?: boolean;
}) {
  return (
    <span className={`priority priority-${priority.toLowerCase()}`}>
      {indicator && <i />}
      {priority.toLowerCase()}
    </span>
  );
}
