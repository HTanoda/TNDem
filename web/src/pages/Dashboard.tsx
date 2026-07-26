import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Archive,
  CalendarClock,
  CheckCircle2,
  History,
  MessageSquare,
  Timer,
} from "lucide-react";
import { api, type CaseSummary } from "@/lib/api";
import { businessDaysUntil, businessRemainClass, businessRemainLabel, cn, daysUntil, formatDate } from "@/lib/utils";
import { StatusBadge } from "@/components/StatusBadge";
import { getLastRead } from "@/lib/lastRead";
import { displayName } from "@/components/AssigneePicker";
import { ImportanceBadge } from "@/components/ImportanceBadge";

type CaseWithArchive = CaseSummary & { archived_year: number | null };

function lastYearRange(): { from: string; to: string } {
  const now = new Date();
  const last = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
  const from = new Date(last);
  from.setDate(last.getDate() - 14);
  const to = new Date(last);
  to.setDate(last.getDate() + 14);
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { from: iso(from), to: iso(to) };
}

export default function Dashboard() {
  const list = useQuery({ queryKey: ["cases"], queryFn: api.cases.list });
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const config = useQuery({ queryKey: ["config"], queryFn: api.config.get });
  const holidays = useMemo(() => new Set(config.data?.holidays ?? []), [config.data?.holidays]);

  const lastYearWindow = useMemo(lastYearRange, []);
  const lastYearQ = useQuery({
    queryKey: ["cases", "window", lastYearWindow.from, lastYearWindow.to],
    queryFn: () =>
      api.cases.window({ from: lastYearWindow.from, to: lastYearWindow.to, includeArchived: true }),
  });

  const cases = list.data ?? [];
  const username = me.data?.username;
  const users = config.data?.users;

  const thisWeek = cases.filter((c) => {
    const n = daysUntil(c.deadline);
    return n !== null && n >= 0 && n <= 7 && c.status !== "完了";
  });
  const overdue = cases
    .filter((c) => {
      const n = daysUntil(c.deadline);
      return n !== null && n < 0 && c.status !== "完了";
    })
    .sort((a, b) => (a.deadline ?? "").localeCompare(b.deadline ?? ""));
  const inProgress = cases.filter((c) => c.status === "進行中").length;
  const done = cases.filter((c) => c.status === "完了").length;

  const lastYear = useMemo(
    () =>
      (lastYearQ.data ?? [])
        .slice()
        .sort((a, b) => (a.deadline ?? "").localeCompare(b.deadline ?? ""))
        .slice(0, 8),
    [lastYearQ.data],
  );

  // 自分宛の指示: 自分が担当の案件で、最終更新日 > 最終既読
  const myCases = useMemo(
    () => (username ? cases.filter((c) => c.assignees.includes(username)) : []),
    [cases, username],
  );
  const unread = useMemo(
    () =>
      myCases
        .filter((c) => {
          if (c.status === "完了") return false;
          const last = getLastRead(c.id);
          return !last || last < c.updated_at;
        })
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .slice(0, 8),
    [myCases],
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">ダッシュボード</h1>
        <p className="mt-1 text-sm text-surface-500 dark:text-surface-400">
          {username ? `${username} さん、` : ""}今週やるべきことと、気になる案件をチェックしましょう
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KPI icon={<CalendarClock className="h-4 w-4" />} label="今週の締切" value={thisWeek.length} tone="brand" />
        <KPI icon={<AlertTriangle className="h-4 w-4" />} label="期日超過" value={overdue.length} tone="red" />
        <KPI icon={<Timer className="h-4 w-4" />} label="進行中" value={inProgress} tone="amber" />
        <KPI icon={<CheckCircle2 className="h-4 w-4" />} label="完了" value={done} tone="emerald" />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="card">
          <header className="flex items-center justify-between border-b border-surface-200 px-4 py-3 dark:border-surface-800">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <CalendarClock className="h-4 w-4 text-brand-600" /> 今週の締切
            </h2>
            <Link to="/cases" className="text-xs text-brand-600 hover:underline dark:text-brand-400">
              すべて見る →
            </Link>
          </header>
          {thisWeek.length === 0 ? (
            <div className="p-6 text-center text-sm text-surface-500 dark:text-surface-400">
              今週は期限間近の案件がありません 🎉
            </div>
          ) : (
            <CaseRowList items={thisWeek} users={users} holidays={holidays} fromPath="/" />
          )}
        </section>

        <section className="card">
          <header className="flex items-center justify-between border-b border-surface-200 px-4 py-3 dark:border-surface-800">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <AlertTriangle className="h-4 w-4 text-red-600" /> 期日超過
            </h2>
            <Link to="/cases" className="text-xs text-brand-600 hover:underline dark:text-brand-400">
              すべて見る →
            </Link>
          </header>
          {overdue.length === 0 ? (
            <div className="p-6 text-center text-sm text-surface-500 dark:text-surface-400">
              超過している案件はありません 🎉
            </div>
          ) : (
            <CaseRowList items={overdue} users={users} holidays={holidays} fromPath="/" />
          )}
        </section>

        <section className="card">
          <header className="flex items-center justify-between border-b border-surface-200 px-4 py-3 dark:border-surface-800">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <MessageSquare className="h-4 w-4 text-amber-600" /> 自分の案件で更新あり
            </h2>
            <Link to="/cases" className="text-xs text-brand-600 hover:underline dark:text-brand-400">
              すべて見る →
            </Link>
          </header>
          {!username ? (
            <div className="p-6 text-center text-sm text-surface-500">ユーザ情報を取得中…</div>
          ) : unread.length === 0 ? (
            <div className="p-6 text-center text-sm text-surface-500 dark:text-surface-400">
              新しい更新はありません。
            </div>
          ) : (
            <CaseRowList items={unread} users={users} holidays={holidays} showNewDot fromPath="/" />
          )}
        </section>
      </div>

      <section className="card">
        <header className="flex items-center justify-between border-b border-surface-200 px-4 py-3 dark:border-surface-800">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <History className="h-4 w-4 text-surface-500" /> 昨年の今頃やっていたこと
          </h2>
          <Link to="/manual" className="text-xs text-brand-600 hover:underline dark:text-brand-400">
            業務マニュアル →
          </Link>
        </header>
        {lastYear.length === 0 ? (
          <div className="p-6 text-center text-sm text-surface-500 dark:text-surface-400">
            前年度の同時期案件はまだありません。運用を続けるとここに蓄積されます。
          </div>
        ) : (
          <CaseRowList items={lastYear} users={users} holidays={holidays} fromPath="/" />
        )}
      </section>
    </div>
  );
}

function CaseRowList({
  items,
  users,
  holidays,
  showNewDot,
  fromPath,
}: {
  items: (CaseSummary | CaseWithArchive)[];
  users?: import("@/lib/api").UserMaster[];
  holidays: Set<string>;
  showNewDot?: boolean;
  fromPath?: string;
}) {
  return (
    <ul className="divide-y divide-surface-200 dark:divide-surface-800">
      {items.map((c) => {
        const n = c.deadline ? businessDaysUntil(c.deadline, holidays) : null;
        const isDone = c.status === "完了";
        const archivedYear = (c as CaseWithArchive).archived_year ?? null;
        const assigneesLabel =
          c.assignees.length === 0
            ? "未割当"
            : c.assignees.map((a) => displayName(users, a)).join(", ");
        return (
          <li key={c.id} className="flex items-center gap-3 px-4 py-3">
            {showNewDot && <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" />}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <ImportanceBadge value={c.importance ?? "中"} />
                <Link
                  to={`/cases/${c.id}`}
                  state={fromPath ? { from: fromPath } : undefined}
                  className={cn(
                    "block truncate text-sm font-medium hover:text-brand-700 dark:hover:text-brand-400",
                    c.importance === "高" && "text-red-600 dark:text-red-400",
                  )}
                >
                  {c.title}
                </Link>
              </div>
              <div className="mt-0.5 truncate text-xs text-surface-500 dark:text-surface-400">
                {c.major_category}
                {c.minor_category ? ` / ${c.minor_category}` : ""} · {assigneesLabel}
              </div>
            </div>
            {archivedYear !== null && (
              <span
                className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                title={`${archivedYear} 年度アーカイブ`}
              >
                <Archive className="h-3 w-3" />
                {archivedYear}
              </span>
            )}
            <StatusBadge status={c.status} />
            <div className="w-24 text-right text-xs tabular-nums text-surface-500 dark:text-surface-400">
              <div>{formatDate(c.deadline)}</div>
              <div className={cn(n === null ? "" : businessRemainClass(n, isDone))}>
                {n === null ? "—" : businessRemainLabel(n, isDone)}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function KPI({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  tone: "brand" | "red" | "amber" | "emerald";
}) {
  const tones = {
    brand: "bg-brand-50 text-brand-700 dark:bg-brand-600/10 dark:text-brand-400",
    red: "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-400",
    amber: "bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-400",
    emerald: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400",
  } as const;
  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-surface-500 dark:text-surface-400">
        <span className={`grid h-6 w-6 place-items-center rounded ${tones[tone]}`}>{icon}</span>
        {label}
      </div>
      <div className="mt-2 text-2xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}
