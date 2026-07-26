import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, History } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { fmtDateTime, FIELD_LABEL, KIND_COLOR, KIND_LABEL, summary } from "@/lib/activityMeta";
import { displayName } from "@/components/AssigneePicker";

export function CaseHistory({ caseId }: { caseId: string }) {
  const [open, setOpen] = useState(false);
  const config = useQuery({ queryKey: ["config"], queryFn: api.config.get });
  const users = config.data?.users;

  const list = useQuery({
    queryKey: ["activity", { caseId, limit: 100 }],
    queryFn: () => api.activity.list({ caseId, limit: 100 }),
    enabled: open,
  });

  const entries = list.data?.entries ?? [];

  return (
    <section className="card">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-4 py-3 text-left"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? (
          <ChevronDown className="h-4 w-4 text-surface-500" />
        ) : (
          <ChevronRight className="h-4 w-4 text-surface-500" />
        )}
        <History className="h-4 w-4 text-surface-500" />
        <h2 className="text-sm font-semibold">この案件の履歴</h2>
        {open && list.data && (
          <span className="chip bg-surface-100 dark:bg-surface-800">{entries.length}</span>
        )}
      </button>

      {open && (
        <div className="border-t border-surface-200 dark:border-surface-800">
          {list.isLoading && (
            <div className="px-4 py-6 text-center text-sm text-surface-500">読み込み中…</div>
          )}
          {!list.isLoading && entries.length === 0 && (
            <div className="px-4 py-6 text-center text-sm text-surface-500 dark:text-surface-400">
              履歴はまだありません
            </div>
          )}
          {entries.length > 0 && (
            <ul className="divide-y divide-surface-200 dark:divide-surface-800">
              {entries.map((e, i) => (
                <li key={i} className="px-4 py-2.5 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs tabular-nums text-surface-500">{fmtDateTime(e.at)}</span>
                    <span className="text-xs text-surface-600 dark:text-surface-400">
                      {displayName(users, e.by ?? "")}
                    </span>
                    <span
                      className={cn(
                        "chip",
                        KIND_COLOR[e.kind] ??
                          "bg-surface-200 text-surface-700 dark:bg-surface-700 dark:text-surface-200",
                      )}
                    >
                      {KIND_LABEL[e.kind] ?? e.kind}
                    </span>
                    <span className="text-xs text-surface-600 dark:text-surface-400">{summary(e)}</span>
                  </div>
                  {e.changes && e.changes.length > 0 && (
                    <div className="mt-1 space-y-0.5 pl-1">
                      {e.changes.map((c, ci) => (
                        <div key={ci} className="text-xs text-surface-500 dark:text-surface-400">
                          {(FIELD_LABEL[c.field] ?? c.field)}: {c.old || "（空）"} → {c.new || "（空）"}
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
