import { PRIORITY_LABELS } from "../../lib/domain.ts";
import type { Priority } from "../../lib/domain.ts";

export function PriorityBadge({ priority }: { priority: Priority }) {
  return (
    <span className={`badge priority-${priority}`}>
      <span className="visually-hidden">Prioridad: </span>
      {PRIORITY_LABELS[priority]}
    </span>
  );
}
