import { cn } from "@/lib/utils";
import type { Status } from "@/lib/api";

const styles: Record<Status, string> = {
  未着手: "bg-surface-100 text-surface-700 dark:bg-surface-800 dark:text-surface-300",
  進行中: "bg-brand-100 text-brand-700 dark:bg-brand-600/20 dark:text-brand-400",
  保留: "bg-amber-100 text-amber-800 dark:bg-amber-600/20 dark:text-amber-400",
  完了: "bg-emerald-100 text-emerald-800 dark:bg-emerald-600/20 dark:text-emerald-400",
};

export function StatusBadge({ status }: { status: Status }) {
  return <span className={cn("chip", styles[status])}>{status}</span>;
}
