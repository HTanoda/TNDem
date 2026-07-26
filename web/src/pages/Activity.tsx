import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { History, RefreshCw, Search, X } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { fmtDateTime, KIND_COLOR, KIND_LABEL, summary } from "@/lib/activityMeta";
import { displayName } from "@/components/AssigneePicker";

export default function Activity() {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [by, setBy] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [limit, setLimit] = useState(200);

  const config = useQuery({ queryKey: ["config"], queryFn: api.config.get });
  const users = config.data?.users;

  const params = useMemo(
    () => ({
      q: q || undefined,
      kind: kind || undefined,
      by: by || undefined,
      from: from || undefined,
      to: to || undefined,
      limit,
    }),
    [q, kind, by, from, to, limit],
  );

  const list = useQuery({
    queryKey: ["activity", params],
    queryFn: () => api.activity.list(params),
  });

  const entries = list.data?.entries ?? [];
  const total = list.data?.total ?? 0;

  const userOptions = useMemo(() => {
    const s = new Set<string>();
    for (const u of users ?? []) if (u.active) s.add(u.login);
    for (const e of entries) if (e.by) s.add(e.by);
    return Array.from(s).sort();
  }, [users, entries]);

  const kindOptions = useMemo(() => {
    const s = new Set<string>();
    for (const e of entries) s.add(e.kind);
    Object.keys(KIND_LABEL).forEach((k) => s.add(k));
    return Array.from(s).sort();
  }, [entries]);

  const reset = () => {
    setQ("");
    setKind("");
    setBy("");
    setFrom("");
    setTo("");
    setLimit(200);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <History className="h-5 w-5" /> 更新履歴
          </h1>
          <p className="mt-1 text-sm text-surface-500 dark:text-surface-400">
            案件の作成・更新・指示/報告/メモ・アーカイブ・翌年度複製などの操作ログ。
          </p>
        </div>
        <button
          className="btn-outline"
          onClick={() => list.refetch()}
          disabled={list.isFetching}
          title="再読み込み"
        >
          <RefreshCw className={cn("h-4 w-4", list.isFetching && "animate-spin")} />
          再読み込み
        </button>
      </div>

      <div className="card sticky top-0 z-20 space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-surface-400" />
            <input
              className="input pl-8"
              placeholder="タイトル・本文・案件IDで検索"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select className="input w-36" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">すべての操作</option>
            {kindOptions.map((k) => (
              <option key={k} value={k}>{KIND_LABEL[k] ?? k}</option>
            ))}
          </select>
          <select className="input w-40" value={by} onChange={(e) => setBy(e.target.value)}>
            <option value="">すべての担当</option>
            {userOptions.map((u) => (
              <option key={u} value={u}>{displayName(users, u)}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-surface-500">期間:</span>
          <input
            type="date"
            className="input w-40"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <span className="text-xs text-surface-400">〜</span>
          <input
            type="date"
            className="input w-40"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
          <span className="ml-2 text-xs font-medium text-surface-500">最大件数:</span>
          <select
            className="input w-24"
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
          >
            <option value={100}>100</option>
            <option value={200}>200</option>
            <option value={500}>500</option>
            <option value={1000}>1000</option>
            <option value={2000}>2000</option>
          </select>
          {(q || kind || by || from || to || limit !== 200) && (
            <button className="btn-ghost ml-auto text-xs" onClick={reset}>
              <X className="h-3 w-3" /> 絞り込み解除
            </button>
          )}
        </div>
      </div>

      <div className="text-xs text-surface-500 dark:text-surface-400">
        表示中: {entries.length} / 該当 {total} 件
        {total > entries.length && (
          <span className="ml-2 text-amber-600">
            （件数上限を超えました。期間や絞り込みを狭めてください）
          </span>
        )}
      </div>

      {list.isLoading && <div className="text-sm text-surface-500">読み込み中…</div>}
      {!list.isLoading && entries.length === 0 && (
        <div className="card p-8 text-center text-sm text-surface-500 dark:text-surface-400">
          該当する履歴がありません。
        </div>
      )}

      <div className="card overflow-hidden">
        <ul className="divide-y divide-surface-200 dark:divide-surface-800">
          {entries.map((e, i) => (
            <li key={i} className="grid grid-cols-12 items-start gap-2 px-4 py-2.5">
              <div className="col-span-2 text-xs tabular-nums text-surface-500">
                {fmtDateTime(e.at)}
              </div>
              <div className="col-span-2 text-sm">
                <span
                  className={cn(
                    "chip",
                    KIND_COLOR[e.kind] ??
                      "bg-surface-200 text-surface-700 dark:bg-surface-700 dark:text-surface-200",
                  )}
                >
                  {KIND_LABEL[e.kind] ?? e.kind}
                </span>
              </div>
              <div className="col-span-2 truncate text-xs text-surface-600 dark:text-surface-400">
                {displayName(users, e.by ?? "")}
              </div>
              <div className="col-span-6 min-w-0">
                {e.case_id ? (
                  <Link
                    to={`/cases/${e.case_id}`}
                    state={{ from: "/activity" }}
                    className="block truncate text-sm font-medium hover:underline"
                  >
                    {e.title || `(案件 ${e.case_id})`}
                  </Link>
                ) : (
                  <div className="truncate text-sm font-medium">{e.title || "—"}</div>
                )}
                <div className="mt-0.5 truncate text-xs text-surface-500 dark:text-surface-400">
                  {summary(e)}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
