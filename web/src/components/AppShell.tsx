import { NavLink, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  CalendarDays,
  CheckCircle2,
  History,
  HelpCircle,
  LayoutDashboard,
  ListChecks,
  Moon,
  Power,
  Settings as Cog,
  SunMedium,
} from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { daysUntil } from "@/lib/utils";
import { useEffect, useMemo, useRef, useState } from "react";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const cases = useQuery({ queryKey: ["cases"], queryFn: api.cases.list });

  const [dark, setDark] = useState<boolean>(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("tndem-theme", dark ? "dark" : "light");
  }, [dark]);

  // ルート切替時にメイン領域を先頭にスクロールし直す（ハッシュ遷移時はブラウザに任せる）
  const mainRef = useRef<HTMLElement | null>(null);
  const location = useLocation();
  useEffect(() => {
    if (location.hash) return;
    mainRef.current?.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [location.pathname]);

  const [confirmShutdown, setConfirmShutdown] = useState(false);
  const [shutdownDone, setShutdownDone] = useState(false);
  const doShutdown = () => {
    setShutdownDone(true);
    setConfirmShutdown(false);
    // サーバはレスポンス送信後すぐ os._exit するため、connection error はここでは無視する
    api.shutdown().catch(() => undefined);
  };

  const counts = useMemo(() => {
    const arr = cases.data ?? [];
    const open = arr.filter((c) => c.status !== "完了").length;
    const thisWeek = arr.filter((c) => {
      if (c.status === "完了") return false;
      const n = daysUntil(c.deadline);
      return n !== null && n >= 0 && n <= 7;
    }).length;
    const overdue = arr.filter((c) => {
      if (c.status === "完了") return false;
      const n = daysUntil(c.deadline);
      return n !== null && n < 0;
    }).length;
    return { open, thisWeek, overdue };
  }, [cases.data]);

  const nav = [
    { to: "/", label: "ダッシュボード", icon: LayoutDashboard, end: true, badge: counts.thisWeek || null, tone: "brand" as const },
    { to: "/cases", label: "案件一覧", icon: ListChecks, badge: counts.open || null, tone: "surface" as const },
    { to: "/gantt", label: "ガント", icon: CalendarDays, badge: null, tone: "surface" as const },
    { to: "/manual", label: "業務マニュアル", icon: BookOpen, badge: null, tone: "surface" as const },
    { to: "/activity", label: "更新履歴", icon: History, badge: null, tone: "surface" as const },
    { to: "/help", label: "ヘルプ", icon: HelpCircle, badge: null, tone: "surface" as const },
    { to: "/settings", label: "設定", icon: Cog, badge: null, tone: "surface" as const },
  ];

  if (shutdownDone) {
    return (
      <div className="grid h-full w-full place-items-center bg-surface-50 p-6 dark:bg-surface-950">
        <div className="card max-w-md p-8 text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <h2 className="mb-2 text-lg font-semibold text-surface-900 dark:text-surface-100">
            TNDem を終了しました
          </h2>
          <p className="text-sm text-surface-600 dark:text-surface-400">
            このタブは手動で閉じてください。
          </p>
          <p className="mt-3 text-xs text-surface-500 dark:text-surface-500">
            タブを閉じ忘れても問題はありません。リロードしても再起動はされません。
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-surface-200 bg-white/80 backdrop-blur dark:border-surface-800 dark:bg-surface-900/80 md:flex">
        <div className="flex h-14 items-center gap-2 px-4 font-semibold">
          <div className="grid h-7 w-7 place-items-center rounded-md bg-brand-600 text-white text-sm">T</div>
          <span className="tracking-wide">TNDem</span>
        </div>
        <nav className="flex-1 space-y-0.5 px-2 py-2">
          {nav.map(({ to, label, icon: Icon, end, badge, tone }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-brand-50 text-brand-700 dark:bg-brand-600/10 dark:text-brand-400"
                    : "text-surface-600 hover:bg-surface-100 hover:text-surface-900 dark:text-surface-300 dark:hover:bg-surface-800 dark:hover:text-surface-100",
                )
              }
            >
              <Icon className="h-4 w-4" />
              <span className="flex-1">{label}</span>
              {badge != null && (
                <span
                  className={cn(
                    "min-w-[1.25rem] rounded-full px-1.5 py-0.5 text-center text-[10px] font-semibold tabular-nums",
                    tone === "brand"
                      ? "bg-brand-600 text-white"
                      : "bg-surface-200 text-surface-700 dark:bg-surface-800 dark:text-surface-300",
                  )}
                >
                  {badge}
                </span>
              )}
            </NavLink>
          ))}
        </nav>
        {counts.overdue > 0 && (
          <div className="mx-2 mb-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
            期日超過 {counts.overdue} 件
          </div>
        )}
        <div className="border-t border-surface-200 p-3 text-xs text-surface-500 dark:border-surface-800 dark:text-surface-400">
          <div className="truncate">
            サインイン: <span className="font-medium text-surface-700 dark:text-surface-200">{me.data?.display || me.data?.username || "…"}</span>
            {me.data?.display && me.data.display !== me.data.username && (
              <span className="ml-1 text-surface-400">({me.data.username})</span>
            )}
          </div>
          <button
            onClick={() => setConfirmShutdown(true)}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-surface-200 bg-white px-2.5 py-1.5 text-xs font-medium text-surface-600 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-300 dark:hover:border-red-500/40 dark:hover:bg-red-500/10 dark:hover:text-red-400"
            title="TNDem のサーバプロセスを完全に停止します"
          >
            <Power className="h-3.5 w-3.5" />
            TNDem を終了
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-surface-200 bg-white/80 px-4 backdrop-blur dark:border-surface-800 dark:bg-surface-900/80">
          <div className="md:hidden font-semibold">TNDem</div>
          <div className="ml-auto flex items-center gap-2">
            <button
              className="btn-ghost"
              onClick={() => setDark((d) => !d)}
              title={dark ? "ライトモード" : "ダークモード"}
            >
              {dark ? <SunMedium className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>
        <main ref={mainRef} className="min-w-0 flex-1 overflow-auto p-4 md:p-6">{children}</main>
      </div>

      {confirmShutdown && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
          onClick={() => setConfirmShutdown(false)}
        >
          <div className="card w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center gap-2">
              <Power className="h-5 w-5 text-red-600 dark:text-red-400" />
              <h3 className="text-lg font-semibold">TNDem を終了しますか？</h3>
            </div>
            <div className="space-y-2 text-sm text-surface-600 dark:text-surface-300">
              <p>
                ブラウザのタブを閉じても、TNDem 本体はバックグラウンドで動き続けます。
                「終了する」を押すと、サーバごと完全に停止します。
              </p>
              <p className="text-xs text-surface-500 dark:text-surface-400">
                （他のメンバーには影響しません。あなたの PC のみで動作中です）
              </p>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button className="btn-ghost" onClick={() => setConfirmShutdown(false)}>
                キャンセル
              </button>
              <button
                className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700"
                onClick={doShutdown}
                autoFocus
              >
                終了する
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
