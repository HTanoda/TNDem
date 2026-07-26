import type { Importance } from "@/lib/api";
import { cn } from "@/lib/utils";

export function ImportanceBadge({
  value,
  showMid = false,
  className,
}: {
  value: Importance;
  showMid?: boolean;
  className?: string;
}) {
  if (value === "中" && !showMid) return null;
  const cls =
    value === "高"
      ? "bg-red-100 text-red-700 ring-1 ring-red-200 dark:bg-red-500/20 dark:text-red-300 dark:ring-red-500/40"
      : value === "低"
        ? "bg-surface-100 text-surface-500 ring-1 ring-surface-200 dark:bg-surface-800 dark:text-surface-400 dark:ring-surface-700"
        : "bg-surface-100 text-surface-600 ring-1 ring-surface-200 dark:bg-surface-800 dark:text-surface-300 dark:ring-surface-700";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold leading-tight",
        cls,
        className,
      )}
      title={`重要度: ${value}`}
    >
      {value}
    </span>
  );
}
