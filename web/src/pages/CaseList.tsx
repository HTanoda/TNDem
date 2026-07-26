import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpDown, Check, Download, Plus, Search, Upload, X } from "lucide-react";
import { api, type Status } from "@/lib/api";
import { businessDaysUntil, businessRemainClass, businessRemainLabel, cn, formatDate } from "@/lib/utils";
import { StatusBadge } from "@/components/StatusBadge";
import NewCaseDialog from "@/components/NewCaseDialog";
import ImportDialog from "@/components/ImportDialog";
import { displayName } from "@/components/AssigneePicker";
import { ImportanceBadge } from "@/components/ImportanceBadge";

type SortKey = "deadline_asc" | "deadline_desc" | "updated_desc" | "title_asc";

const STATUS_CHOICES: Status[] = ["未着手", "進行中", "保留", "完了"];

export default function CaseList() {
  const list = useQuery({ queryKey: ["cases"], queryFn: api.cases.list });
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const config = useQuery({ queryKey: ["config"], queryFn: api.config.get });
  const users = config.data?.users;
  const holidays = useMemo(() => new Set(config.data?.holidays ?? []), [config.data?.holidays]);

  const [q, setQ] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [statuses, setStatuses] = useState<Set<Status>>(
    () => new Set<Status>(["未着手", "進行中", "保留"]),
  );
  const [assignee, setAssignee] = useState<string>("");
  const [onlyMine, setOnlyMine] = useState(false);
  const [sort, setSort] = useState<SortKey>("deadline_asc");

  const cases = list.data ?? [];
  const assigneeOptions = useMemo(() => {
    const s = new Set<string>();
    for (const c of cases) c.assignees.forEach((a) => s.add(a));
    for (const u of users ?? []) if (u.active) s.add(u.login);
    return Array.from(s).sort();
  }, [cases, users]);

  const filtered = useMemo(() => {
    const t = q.toLowerCase();
    return cases.filter((c) => {
      if (!statuses.has(c.status)) return false;
      if (assignee && !c.assignees.includes(assignee)) return false;
      if (onlyMine && me.data && !c.assignees.includes(me.data.username)) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(t) ||
        c.major_category.toLowerCase().includes(t) ||
        c.minor_category.toLowerCase().includes(t) ||
        c.assignees.some((a) => a.toLowerCase().includes(t))
      );
    });
  }, [cases, statuses, assignee, onlyMine, me.data, q]);

  const grouped = useMemo(() => {
    const map = new Map<string, { major: string; minors: Map<string, typeof filtered> }>();
    for (const c of filtered) {
      const mk = c.major_category || "(未分類)";
      const nk = c.minor_category || "(—)";
      if (!map.has(mk)) map.set(mk, { major: mk, minors: new Map() });
      const node = map.get(mk)!;
      if (!node.minors.has(nk)) node.minors.set(nk, []);
      node.minors.get(nk)!.push(c);
    }
    const sorter = (a: (typeof filtered)[number], b: (typeof filtered)[number]) => {
      switch (sort) {
        case "deadline_asc":
          return (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999");
        case "deadline_desc":
          return (b.deadline ?? "0000").localeCompare(a.deadline ?? "0000");
        case "updated_desc":
          return b.updated_at.localeCompare(a.updated_at);
        case "title_asc":
          return a.title.localeCompare(b.title, "ja");
      }
    };
    for (const n of map.values()) for (const arr of n.minors.values()) arr.sort(sorter);
    return Array.from(map.values()).sort((a, b) => a.major.localeCompare(b.major, "ja"));
  }, [filtered, sort]);

  const toggleStatus = (s: Status) => {
    setStatuses((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">案件一覧</h1>
          <p className="mt-1 text-sm text-surface-500 dark:text-surface-400">
            表示中: {filtered.length} / 全 {cases.length} 件
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            className="btn-outline"
            href={api.casesCsvUrl({
              status: statuses.size === 1 ? Array.from(statuses)[0] : undefined,
              assignee: assignee || undefined,
            })}
            title="現在の絞り込み（ステータス単一選択時のみ反映）でCSVを書き出します。Excel で開くと文字化けしません"
          >
            <Download className="h-4 w-4" /> CSV出力
          </a>
          <button
            className="btn-outline"
            onClick={() => setShowImport(true)}
            title="CSV から案件を一括取り込み（全件置換 / UPSERT / 追加のみを選択）"
          >
            <Upload className="h-4 w-4" /> CSV取込
          </button>
          <button className="btn-primary" onClick={() => setShowNew(true)}>
            <Plus className="h-4 w-4" /> 新規案件
          </button>
        </div>
      </div>

      <div className="card sticky top-0 z-20 space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-surface-400" />
            <input
              className="input pl-8"
              placeholder="タイトル・区分・担当者で検索"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>

          <select className="input w-40" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">すべての担当</option>
            {assigneeOptions.map((a) => (
              <option key={a} value={a}>{displayName(users, a)}</option>
            ))}
          </select>

          <button
            className={cn(
              "btn text-xs",
              onlyMine
                ? "bg-brand-600 text-white hover:bg-brand-700"
                : "btn-outline",
            )}
            onClick={() => setOnlyMine((v) => !v)}
            title="自分が担当の案件だけ表示"
          >
            {onlyMine && <Check className="h-3.5 w-3.5" />} 自分の案件のみ
          </button>

          <div className="ml-auto flex items-center gap-1.5">
            <ArrowUpDown className="h-4 w-4 text-surface-400" />
            <select className="input w-36" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              <option value="deadline_asc">締切が近い順</option>
              <option value="deadline_desc">締切が遠い順</option>
              <option value="updated_desc">更新が新しい順</option>
              <option value="title_asc">タイトル順</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-medium text-surface-500">ステータス:</span>
          {STATUS_CHOICES.map((s) => {
            const active = statuses.has(s);
            return (
              <button
                key={s}
                onClick={() => toggleStatus(s)}
                className={cn(
                  "chip cursor-pointer transition-colors",
                  active
                    ? s === "完了"
                      ? "bg-emerald-600 text-white"
                      : s === "保留"
                        ? "bg-amber-500 text-white"
                        : s === "進行中"
                          ? "bg-brand-600 text-white"
                          : "bg-surface-600 text-white"
                    : "bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-400 dark:hover:bg-surface-700",
                )}
              >
                {active && <Check className="mr-0.5 h-3 w-3" />}
                {s}
              </button>
            );
          })}
          {(q || assignee || onlyMine || statuses.size !== 4) && (
            <button
              className="btn-ghost ml-auto text-xs"
              onClick={() => {
                setQ("");
                setAssignee("");
                setOnlyMine(false);
                setStatuses(new Set(STATUS_CHOICES));
              }}
            >
              <X className="h-3 w-3" /> 絞り込み解除
            </button>
          )}
        </div>
      </div>

      {list.isLoading && <div className="text-sm text-surface-500">読み込み中…</div>}

      {!list.isLoading && grouped.length === 0 && (
        <div className="card p-8 text-center text-sm text-surface-500 dark:text-surface-400">
          {cases.length === 0 ? "まだ案件がありません。" : "該当する案件がありません。"}
        </div>
      )}

      <div className="space-y-6">
        {grouped.map((g) => (
          <section key={g.major} className="space-y-3">
            <h2 className="text-sm font-semibold text-surface-700 dark:text-surface-200">{g.major}</h2>
            {Array.from(g.minors.entries()).map(([minor, items]) => (
              <div key={minor} className="card overflow-hidden">
                <div className="border-b border-surface-200 bg-surface-50 px-4 py-2 text-xs font-medium text-surface-600 dark:border-surface-800 dark:bg-surface-900/50 dark:text-surface-400">
                  {minor} <span className="ml-1 text-surface-400">({items.length})</span>
                </div>
                <ul className="divide-y divide-surface-200 dark:divide-surface-800">
                  {items.map((c) => {
                    const n = c.deadline ? businessDaysUntil(c.deadline, holidays) : null;
                    const importance = c.importance ?? "中";
                    const isDone = c.status === "完了";
                    const remainCls = n === null ? "text-surface-400" : businessRemainClass(n, isDone);
                    const remainLabel = n === null ? "—" : businessRemainLabel(n, isDone);
                    return (
                      <li key={c.id}>
                        <Link
                          to={`/cases/${c.id}`}
                          state={{ from: "/cases" }}
                          className="grid grid-cols-12 items-center gap-2 px-4 py-3 hover:bg-surface-50 dark:hover:bg-surface-800/50"
                        >
                          <div className="col-span-6 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <ImportanceBadge value={importance} />
                              <div
                                className={cn(
                                  "truncate text-sm font-medium",
                                  importance === "高" && "text-red-600 dark:text-red-400",
                                )}
                              >
                                {c.title}
                              </div>
                            </div>
                            <div className="mt-0.5 text-xs text-surface-500 dark:text-surface-400">
                              {c.assignees.length === 0
                                ? "未割当"
                                : c.assignees.map((a) => displayName(users, a)).join(", ")}
                            </div>
                          </div>
                          <div className="col-span-2"><StatusBadge status={c.status} /></div>
                          <div className="col-span-2">
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-200 dark:bg-surface-800">
                                <div className="h-full bg-brand-500" style={{ width: `${c.progress_pct}%` }} />
                              </div>
                              <span className="text-xs tabular-nums text-surface-500">{c.progress_pct}%</span>
                            </div>
                          </div>
                          <div className="col-span-2 text-right text-xs tabular-nums text-surface-500 dark:text-surface-400">
                            <div>{formatDate(c.deadline)}</div>
                            <div className={cn("mt-0.5 text-[11px]", remainCls)}>{remainLabel}</div>
                          </div>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </section>
        ))}
      </div>

      {showNew && <NewCaseDialog onClose={() => setShowNew(false)} />}
      {showImport && <ImportDialog onClose={() => setShowImport(false)} />}
    </div>
  );
}
