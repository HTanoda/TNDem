import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  addDays,
  differenceInCalendarDays,
  eachDayOfInterval,
  eachMonthOfInterval,
  endOfMonth,
  format,
  isSameDay,
  isWeekend,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { ja } from "date-fns/locale";
import { ChevronDown, ChevronRight } from "lucide-react";
import { api, type GanttBar as GanttBarType, type GanttResponse, type UserMaster } from "@/lib/api";
import { cn } from "@/lib/utils";
import { displayName } from "@/components/AssigneePicker";
import { ImportanceBadge } from "@/components/ImportanceBadge";
import { useToast } from "@/components/Toast";

type GroupBy = "major" | "minor" | "assignee" | "none";
type Scale = "day" | "week" | "month";
type ImportanceFilter = "all" | "high_mid" | "high";

const IMPORTANCE_PARAM: Record<ImportanceFilter, "high" | "high_mid" | undefined> = {
  all: undefined,
  high_mid: "high_mid",
  high: "high",
};

const SCALE: Record<Scale, { pxPerDay: number }> = {
  day: { pxPerDay: 32 },
  week: { pxPerDay: 14 },
  month: { pxPerDay: 3 },
};

const LEFT_COL_WIDTH = 320;
const ROW_HEIGHT = 32;
const COLLAPSED_KEY = "tndem-gantt-collapsed";
const SCALE_KEY = "tndem-gantt-scale";

function loadCollapsed(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function saveCollapsed(s: Set<string>) {
  localStorage.setItem(COLLAPSED_KEY, JSON.stringify(Array.from(s)));
}

function loadScale(): Scale {
  try {
    const raw = localStorage.getItem(SCALE_KEY);
    if (raw === "day" || raw === "week" || raw === "month") return raw;
  } catch {
    // ignore
  }
  return "day";
}

function saveScale(s: Scale) {
  localStorage.setItem(SCALE_KEY, s);
}

export default function Gantt() {
  const [groupBy, setGroupBy] = useState<GroupBy>("major");
  const [scale, setScale] = useState<Scale>(() => loadScale());
  const [importance, setImportance] = useState<ImportanceFilter>("all");
  const scrollRef = useRef<HTMLDivElement>(null);
  const data = useQuery({
    queryKey: ["gantt", groupBy, importance],
    queryFn: () => api.gantt({ groupBy, importance: IMPORTANCE_PARAM[importance] }),
  });
  const config = useQuery({ queryKey: ["config"], queryFn: api.config.get });

  const [collapsed, setCollapsed] = useState<Set<string>>(() => loadCollapsed());
  const toggleCollapsed = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveCollapsed(next);
      return next;
    });
  };
  const collapseAll = () => {
    if (!data.data) return;
    const next = new Set(data.data.groups.map((g) => g.key));
    saveCollapsed(next);
    setCollapsed(next);
  };
  const expandAll = () => {
    saveCollapsed(new Set());
    setCollapsed(new Set());
  };

  const range = useMemo(() => computeRange(data.data), [data.data]);

  useEffect(() => {
    if (!range || !scrollRef.current) return;
    const { pxPerDay } = SCALE[scale];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const offset = differenceInCalendarDays(today, range.start) * pxPerDay;
    const el = scrollRef.current;
    const target = Math.max(0, offset - el.clientWidth / 3);
    el.scrollTo({ left: target, behavior: "auto" });
  }, [range, scale]);

  return (
    <div className="mx-auto max-w-[1600px] space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">ガントチャート</h1>
          <p className="mt-1 text-sm text-surface-500 dark:text-surface-400">
            バーをドラッグで期間変更、両端をドラッグで片側のみ変更できます。見出しクリックで折りたたみ。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ExcelExportButton />
          <button className="btn-outline text-xs" onClick={expandAll}>全展開</button>
          <button className="btn-outline text-xs" onClick={collapseAll}>全折りたたみ</button>
          <Seg
            value={importance}
            options={[
              { value: "all", label: "すべて" },
              { value: "high_mid", label: "高・中" },
              { value: "high", label: "高" },
            ]}
            onChange={(v) => setImportance(v as ImportanceFilter)}
          />
          <Seg
            value={groupBy}
            options={[
              { value: "major", label: "大区分" },
              { value: "minor", label: "小区分" },
              { value: "assignee", label: "担当者" },
              { value: "none", label: "全体" },
            ]}
            onChange={(v) => setGroupBy(v as GroupBy)}
          />
          <Seg
            value={scale}
            options={[
              { value: "day", label: "日" },
              { value: "week", label: "週" },
              { value: "month", label: "月" },
            ]}
            onChange={(v) => {
              const next = v as Scale;
              setScale(next);
              saveScale(next);
            }}
          />
        </div>
      </div>

      {data.isLoading && <div className="text-sm text-surface-500">読み込み中…</div>}

      {data.data && range && (
        <div className="card overflow-hidden">
          <div
            ref={scrollRef}
            className="overflow-x-scroll overflow-y-auto"
            style={{ maxHeight: "calc(100vh - 220px)" }}
          >
            <GanttView
              data={data.data}
              range={range}
              scale={scale}
              users={config.data?.users}
              collapsed={collapsed}
              onToggleCollapse={toggleCollapsed}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function computeRange(data?: GanttResponse): { start: Date; end: Date } | null {
  if (!data) return null;
  const dates: Date[] = [];
  for (const g of data.groups) {
    for (const b of g.bars) {
      if (b.start) dates.push(new Date(b.start));
      if (b.end) dates.push(new Date(b.end));
    }
  }
  const now = new Date();
  if (dates.length === 0) {
    return { start: startOfWeek(now, { weekStartsOn: 1 }), end: addDays(now, 60) };
  }
  const min = new Date(Math.min(...dates.map((d) => d.getTime()), now.getTime()));
  const max = new Date(Math.max(...dates.map((d) => d.getTime()), now.getTime()));
  return {
    start: startOfMonth(min),
    end: endOfMonth(addDays(max, 14)),
  };
}

function Seg<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex rounded-md border border-surface-200 bg-white p-0.5 text-sm dark:border-surface-700 dark:bg-surface-900">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded px-2.5 py-1 text-xs font-medium transition-colors",
            value === o.value
              ? "bg-brand-600 text-white shadow-sm"
              : "text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

interface Tick {
  date: Date;
  offset: number;
  width: number;
  label: string;
  weekend: boolean;
  isMonthStart?: boolean;
}

function GanttView({
  data,
  range,
  scale,
  users,
  collapsed,
  onToggleCollapse,
}: {
  data: GanttResponse;
  range: { start: Date; end: Date };
  scale: Scale;
  users?: UserMaster[];
  collapsed: Set<string>;
  onToggleCollapse: (key: string) => void;
}) {
  const { pxPerDay } = SCALE[scale];
  const totalDays = differenceInCalendarDays(range.end, range.start) + 1;
  const gridWidth = totalDays * pxPerDay;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayOffset = differenceInCalendarDays(today, range.start) * pxPerDay;

  const months = useMemo(
    () => eachMonthOfInterval({ start: range.start, end: range.end }),
    [range.start, range.end],
  );

  const bottomTicks: Tick[] = useMemo(() => {
    if (scale === "day") {
      return eachDayOfInterval({ start: range.start, end: range.end }).map((d) => ({
        date: d,
        offset: differenceInCalendarDays(d, range.start) * pxPerDay,
        width: pxPerDay,
        label: String(d.getDate()),
        weekend: isWeekend(d),
        isMonthStart: d.getDate() === 1,
      }));
    }
    if (scale === "week") {
      const out: Tick[] = [];
      let cur = startOfWeek(range.start, { weekStartsOn: 1 });
      if (cur < range.start) cur = addDays(cur, 7);
      while (cur <= range.end) {
        const offset = differenceInCalendarDays(cur, range.start) * pxPerDay;
        out.push({
          date: cur,
          offset,
          width: 7 * pxPerDay,
          label: format(cur, "M/d"),
          weekend: false,
        });
        cur = addDays(cur, 7);
      }
      return out;
    }
    return months.map((m) => {
      const start = m < range.start ? range.start : m;
      const end = endOfMonth(m) > range.end ? range.end : endOfMonth(m);
      const offset = differenceInCalendarDays(start, range.start) * pxPerDay;
      const width = (differenceInCalendarDays(end, start) + 1) * pxPerDay;
      return {
        date: m,
        offset,
        width,
        label: format(m, "M月"),
        weekend: false,
      };
    });
  }, [scale, range.start, range.end, pxPerDay, months]);

  const topTicks = useMemo(() => {
    if (scale === "month") {
      const years = Array.from(new Set(months.map((m) => m.getFullYear())));
      return years.map((y) => {
        const firstM = months.find((m) => m.getFullYear() === y)!;
        const lastM = [...months].reverse().find((m) => m.getFullYear() === y)!;
        const start = firstM < range.start ? range.start : firstM;
        const end = endOfMonth(lastM) > range.end ? range.end : endOfMonth(lastM);
        const offset = differenceInCalendarDays(start, range.start) * pxPerDay;
        const width = (differenceInCalendarDays(end, start) + 1) * pxPerDay;
        return { offset, width, label: `${y}年` };
      });
    }
    return months.map((m) => {
      const start = m < range.start ? range.start : m;
      const end = endOfMonth(m) > range.end ? range.end : endOfMonth(m);
      const offset = differenceInCalendarDays(start, range.start) * pxPerDay;
      const width = (differenceInCalendarDays(end, start) + 1) * pxPerDay;
      return { offset, width, label: format(m, "yyyy年M月", { locale: ja }) };
    });
  }, [scale, months, range.start, range.end, pxPerDay]);

  return (
    <div className="min-w-max text-sm">
      {/* ヘッダ: 2段 */}
      <div className="sticky top-0 z-20 flex border-b border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        <div
          className="sticky left-0 z-30 flex items-center border-r border-surface-200 bg-white px-3 text-xs font-semibold dark:border-surface-800 dark:bg-surface-900"
          style={{ width: LEFT_COL_WIDTH }}
        >
          グループ / 案件
        </div>
        <div className="relative" style={{ width: gridWidth, height: 56 }}>
          {topTicks.map((t, i) => (
            <div
              key={`top-${i}`}
              className="absolute top-0 flex h-7 items-center border-l-2 border-surface-300 px-2 text-xs font-semibold text-surface-600 dark:border-surface-700 dark:text-surface-300"
              style={{ left: t.offset, width: t.width }}
            >
              <span className="whitespace-nowrap">{t.label}</span>
            </div>
          ))}
          <div className="absolute left-0 right-0 top-7 h-px bg-surface-200 dark:bg-surface-800" />
          {bottomTicks.map((t, i) => (
            <div
              key={`bot-${i}`}
              className={cn(
                "absolute top-7 flex h-7 items-center justify-center text-[11px] tabular-nums",
                t.weekend
                  ? "bg-surface-100/70 text-surface-400 dark:bg-surface-800/40 dark:text-surface-500"
                  : "text-surface-500 dark:text-surface-400",
                isSameDay(t.date, today) ? "font-semibold text-brand-600 dark:text-brand-400" : "",
                t.isMonthStart
                  ? "border-l-2 border-surface-300 dark:border-surface-700"
                  : "border-l border-surface-200 dark:border-surface-800",
              )}
              style={{ left: t.offset, width: t.width }}
            >
              {t.label}
            </div>
          ))}
        </div>
      </div>

      {/* 本体 */}
      {data.groups.map((g) => {
        const isCollapsed = collapsed.has(g.key);
        return (
          <div key={g.key}>
            <button
              type="button"
              onClick={() => onToggleCollapse(g.key)}
              className="flex w-full cursor-pointer border-b border-surface-200 bg-surface-50 text-left hover:bg-surface-100 dark:border-surface-800 dark:bg-surface-900/60 dark:hover:bg-surface-800/60"
            >
              <div
                className="sticky left-0 z-10 flex items-center gap-1 truncate border-r border-surface-200 bg-surface-50 px-2 py-1.5 text-xs font-semibold text-surface-700 dark:border-surface-800 dark:bg-surface-900/60 dark:text-surface-200"
                style={{ width: LEFT_COL_WIDTH }}
                title={g.label}
              >
                {isCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-surface-400" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-surface-400" />
                )}
                <span className="truncate">{g.label}</span>
                <span className="ml-1 font-normal text-surface-400">({g.bars.length})</span>
              </div>
              <div className="relative" style={{ width: gridWidth, height: 28 }}>
                <GridBackground ticks={bottomTicks} height={28} />
                <TodayLine offset={todayOffset} gridWidth={gridWidth} />
              </div>
            </button>

            {!isCollapsed &&
              g.bars.map((bar) => (
                <BarRow
                  key={bar.case_id}
                  bar={bar}
                  range={range}
                  pxPerDay={pxPerDay}
                  gridWidth={gridWidth}
                  bottomTicks={bottomTicks}
                  todayOffset={todayOffset}
                  users={users}
                />
              ))}
          </div>
        );
      })}
    </div>
  );
}

function BarRow({
  bar,
  range,
  pxPerDay,
  gridWidth,
  bottomTicks,
  todayOffset,
  users,
}: {
  bar: GanttBarType;
  range: { start: Date; end: Date };
  pxPerDay: number;
  gridWidth: number;
  bottomTicks: Tick[];
  todayOffset: number;
  users?: UserMaster[];
}) {
  const start = bar.start ? new Date(bar.start) : null;
  const end = bar.end ? new Date(bar.end) : null;
  const s = start ? differenceInCalendarDays(start, range.start) : null;
  const e = end ? differenceInCalendarDays(end, range.start) + 1 : null;
  const barLeft = s !== null ? s * pxPerDay : null;
  const barWidth = s !== null && e !== null ? Math.max(pxPerDay, (e - s) * pxPerDay) : null;

  return (
    <div className="group flex border-b border-surface-100 hover:bg-surface-50/70 dark:border-surface-800/50 dark:hover:bg-surface-800/30">
      <div
        className="sticky left-0 z-10 flex items-center gap-2 border-r border-surface-200 bg-white px-3 py-1.5 dark:border-surface-800 dark:bg-surface-900 group-hover:bg-surface-50 dark:group-hover:bg-surface-800/30"
        style={{ width: LEFT_COL_WIDTH }}
      >
        <ImportanceBadge value={bar.importance ?? "中"} />
        <NavTo
          id={bar.case_id}
          className="min-w-0 flex-1 truncate text-xs hover:text-brand-700 dark:hover:text-brand-400"
        >
          <span
            title={bar.title}
            className={cn(bar.importance === "高" && "font-semibold text-red-600 dark:text-red-400")}
          >
            {bar.title}
          </span>
        </NavTo>
        <AssigneeChips assignees={bar.assignees} users={users} />
      </div>
      <div className="relative" style={{ width: gridWidth, height: ROW_HEIGHT }}>
        <GridBackground ticks={bottomTicks} height={ROW_HEIGHT} />
        <TodayLine offset={todayOffset} gridWidth={gridWidth} />
        {barLeft !== null && barWidth !== null && (
          <DraggableBar
            caseId={bar.case_id}
            label={bar.title}
            status={bar.status}
            progress={bar.progress_pct}
            initialLeft={barLeft}
            initialWidth={barWidth}
            pxPerDay={pxPerDay}
            rangeStart={range.start}
            gridWidth={gridWidth}
          />
        )}
      </div>
    </div>
  );
}

function AssigneeChips({ assignees, users }: { assignees: string[]; users?: UserMaster[] }) {
  if (!assignees || assignees.length === 0) {
    return <span className="shrink-0 text-[10px] text-surface-400">未割当</span>;
  }
  const visible = assignees.slice(0, 2);
  const rest = assignees.length - visible.length;
  const loginSet = new Set((users ?? []).map((u) => u.login));
  return (
    <div className="flex shrink-0 items-center gap-1">
      {visible.map((a) => {
        const registered = loginSet.has(a);
        return (
          <span
            key={a}
            className={cn(
              "inline-flex max-w-[88px] truncate rounded-full px-1.5 py-0.5 text-[10px] leading-tight",
              registered
                ? "bg-brand-50 text-brand-700 ring-1 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-300 dark:ring-brand-500/30"
                : "bg-amber-50 text-amber-800 ring-1 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-500/30",
            )}
            title={registered ? displayName(users, a) : `未登録: ${a}`}
          >
            {displayName(users, a)}
          </span>
        );
      })}
      {rest > 0 && (
        <span className="inline-flex rounded-full bg-surface-100 px-1.5 py-0.5 text-[10px] text-surface-600 dark:bg-surface-800 dark:text-surface-300">
          +{rest}
        </span>
      )}
    </div>
  );
}

function NavTo({
  id,
  className,
  children,
}: {
  id: string;
  className?: string;
  children: React.ReactNode;
}) {
  const nav = useNavigate();
  return (
    <button type="button" className={cn("block w-full text-left", className)} onClick={() => nav(`/cases/${id}`)}>
      {children}
    </button>
  );
}

function GridBackground({ ticks, height }: { ticks: Tick[]; height: number }) {
  return (
    <div className="pointer-events-none absolute inset-0" style={{ height }}>
      {ticks.map((t, i) => (
        <div
          key={i}
          className={cn(
            "absolute top-0 h-full",
            t.weekend ? "bg-surface-100/60 dark:bg-surface-800/30" : "",
            t.isMonthStart
              ? "border-l-2 border-surface-300 dark:border-surface-700"
              : "border-l border-surface-200/70 dark:border-surface-800/60",
          )}
          style={{ left: t.offset, width: t.width }}
        />
      ))}
    </div>
  );
}

function TodayLine({ offset, gridWidth }: { offset: number; gridWidth: number }) {
  if (offset < 0 || offset > gridWidth) return null;
  return (
    <div
      className="pointer-events-none absolute top-0 z-[1] h-full bg-orange-300/45 dark:bg-orange-400/30"
      style={{ left: offset - 1.5, width: 3 }}
    />
  );
}

type DragMode = "move" | "resize-left" | "resize-right";

function DraggableBar({
  caseId,
  label,
  status,
  progress,
  initialLeft,
  initialWidth,
  pxPerDay,
  rangeStart,
  gridWidth,
}: {
  caseId: string;
  label: string;
  status: string;
  progress: number;
  initialLeft: number;
  initialWidth: number;
  pxPerDay: number;
  rangeStart: Date;
  gridWidth: number;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [dragLeft, setDragLeft] = useState<number | null>(null);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const dragStateRef = useRef<{
    mode: DragMode;
    startX: number;
    origLeft: number;
    origWidth: number;
    moved: boolean;
  } | null>(null);

  const left = dragLeft ?? initialLeft;
  const width = dragWidth ?? initialWidth;

  const bg =
    status === "完了"
      ? "bg-emerald-500"
      : status === "保留"
        ? "bg-amber-500"
        : status === "進行中"
          ? "bg-brand-500"
          : "bg-surface-400 dark:bg-surface-600";

  const startDrag = (e: React.PointerEvent, mode: DragMode) => {
    e.stopPropagation();
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    dragStateRef.current = {
      mode,
      startX: e.clientX,
      origLeft: initialLeft,
      origWidth: initialWidth,
      moved: false,
    };
    setDragging(true);
    setDragLeft(initialLeft);
    setDragWidth(initialWidth);
  };

  const onMove = (e: React.PointerEvent) => {
    const st = dragStateRef.current;
    if (!st) return;
    const dx = e.clientX - st.startX;
    if (Math.abs(dx) > 2) st.moved = true;
    const snap = (v: number) => Math.round(v / pxPerDay) * pxPerDay;
    if (st.mode === "move") {
      const l = Math.max(0, Math.min(gridWidth - st.origWidth, st.origLeft + dx));
      setDragLeft(snap(l));
      setDragWidth(st.origWidth);
    } else if (st.mode === "resize-right") {
      const w = Math.max(pxPerDay, st.origWidth + dx);
      setDragLeft(st.origLeft);
      setDragWidth(snap(w));
    } else {
      const newLeft = Math.max(0, st.origLeft + dx);
      const maxLeft = st.origLeft + st.origWidth - pxPerDay;
      const l = Math.min(maxLeft, newLeft);
      const w = st.origWidth - (l - st.origLeft);
      setDragLeft(snap(l));
      setDragWidth(Math.max(pxPerDay, snap(w)));
    }
  };

  const commit = async () => {
    const st = dragStateRef.current;
    dragStateRef.current = null;
    setDragging(false);
    if (!st || !st.moved || dragLeft === null || dragWidth === null) {
      setDragLeft(null);
      setDragWidth(null);
      return;
    }
    if (dragLeft === initialLeft && dragWidth === initialWidth) {
      setDragLeft(null);
      setDragWidth(null);
      return;
    }
    const startDays = Math.round(dragLeft / pxPerDay);
    const endDays = Math.round((dragLeft + dragWidth) / pxPerDay) - 1;
    const newStart = addDays(rangeStart, startDays);
    const newEnd = addDays(rangeStart, endDays);
    const toIso = (d: Date) => format(d, "yyyy-MM-dd");
    setSaving(true);
    try {
      const current = await api.cases.get(caseId);
      const payload = {
        ...current.data,
        start_date: toIso(newStart),
        deadline: toIso(newEnd),
      };
      await api.cases.update(caseId, payload, current.etag ?? "");
      toast.success(`「${label}」の期間を ${toIso(newStart)} 〜 ${toIso(newEnd)} に変更`);
      qc.invalidateQueries({ queryKey: ["gantt"] });
      qc.invalidateQueries({ queryKey: ["cases"] });
      qc.invalidateQueries({ queryKey: ["case", caseId] });
    } catch (err: any) {
      if (err?.status === 409) {
        toast.error("他のユーザが先に更新していました。再読み込みします");
      } else {
        toast.error("日付の変更に失敗しました");
      }
      qc.invalidateQueries({ queryKey: ["gantt"] });
    } finally {
      setSaving(false);
      setDragLeft(null);
      setDragWidth(null);
    }
  };

  return (
    <div
      onPointerDown={(e) => {
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const x = e.clientX - rect.left;
        const mode: DragMode = x < 6 ? "resize-left" : x > rect.width - 6 ? "resize-right" : "move";
        startDrag(e, mode);
      }}
      onPointerMove={onMove}
      onPointerUp={commit}
      onPointerCancel={commit}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "absolute top-1 z-[2] flex h-6 touch-none select-none items-center overflow-hidden rounded-md shadow-sm ring-1 ring-black/5 transition-shadow hover:shadow-md hover:ring-brand-500/40 dark:ring-white/5",
        dragging ? "cursor-grabbing opacity-85" : "cursor-grab",
        saving && "opacity-60",
      )}
      style={{ left, width }}
      title={`${label} (${progress}%)`}
    >
      <div className={cn("h-full flex-shrink-0 opacity-95", bg)} style={{ width: `${progress}%` }} />
      <div className={cn("h-full flex-1 opacity-40", bg)} />
      <div
        className="absolute left-0 top-0 h-full w-1.5 cursor-ew-resize hover:bg-white/30"
        onPointerDown={(e) => startDrag(e, "resize-left")}
      />
      <div
        className="absolute right-0 top-0 h-full w-1.5 cursor-ew-resize hover:bg-white/30"
        onPointerDown={(e) => startDrag(e, "resize-right")}
      />
      {width > 52 && (
        <div className="pointer-events-none absolute inset-0 flex items-center px-1.5 text-[10px] font-medium text-white/95">
          <span className="truncate">{progress}%</span>
        </div>
      )}
    </div>
  );
}

type Preset =
  | "fy"
  | "h1"
  | "h2"
  | "q1"
  | "q2"
  | "q3"
  | "q4"
  | "last30"
  | "last90"
  | "next90"
  | "custom";

function currentFiscalYear(today: Date): number {
  return today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
}

function fmt(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function rangeForPreset(preset: Preset, today: Date): { from: string; to: string } | null {
  const fy = currentFiscalYear(today);
  const mk = (y: number, m: number, d: number) => fmt(new Date(y, m - 1, d));
  switch (preset) {
    case "fy":
      return { from: mk(fy, 4, 1), to: mk(fy + 1, 3, 31) };
    case "h1":
      return { from: mk(fy, 4, 1), to: mk(fy, 9, 30) };
    case "h2":
      return { from: mk(fy, 10, 1), to: mk(fy + 1, 3, 31) };
    case "q1":
      return { from: mk(fy, 4, 1), to: mk(fy, 6, 30) };
    case "q2":
      return { from: mk(fy, 7, 1), to: mk(fy, 9, 30) };
    case "q3":
      return { from: mk(fy, 10, 1), to: mk(fy, 12, 31) };
    case "q4":
      return { from: mk(fy + 1, 1, 1), to: mk(fy + 1, 3, 31) };
    case "last30": {
      const to = new Date(today);
      const from = new Date(today);
      from.setDate(from.getDate() - 29);
      return { from: fmt(from), to: fmt(to) };
    }
    case "last90": {
      const to = new Date(today);
      const from = new Date(today);
      from.setDate(from.getDate() - 89);
      return { from: fmt(from), to: fmt(to) };
    }
    case "next90": {
      const from = new Date(today);
      const to = new Date(today);
      to.setDate(to.getDate() + 89);
      return { from: fmt(from), to: fmt(to) };
    }
    case "custom":
      return null;
  }
}

const PRESETS: { value: Preset; label: string }[] = [
  { value: "fy", label: "年度" },
  { value: "h1", label: "上期" },
  { value: "h2", label: "下期" },
  { value: "q1", label: "Q1" },
  { value: "q2", label: "Q2" },
  { value: "q3", label: "Q3" },
  { value: "q4", label: "Q4" },
  { value: "last30", label: "直近30日" },
  { value: "last90", label: "直近90日" },
  { value: "next90", label: "今後90日" },
  { value: "custom", label: "カスタム" },
];

function ExcelExportButton() {
  const [open, setOpen] = useState(false);
  const [preset, setPreset] = useState<Preset>("fy");
  const [importance, setImportance] = useState<ImportanceFilter>("all");
  const today = useMemo(() => new Date(), []);
  const presetRange = useMemo(() => rangeForPreset(preset, today), [preset, today]);
  const [customFrom, setCustomFrom] = useState(fmt(today));
  const [customTo, setCustomTo] = useState(() => {
    const d = new Date(today);
    d.setDate(d.getDate() + 30);
    return fmt(d);
  });
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const { from, to } = preset === "custom"
    ? { from: customFrom, to: customTo }
    : presetRange ?? { from: "", to: "" };

  const days = useMemo(() => {
    if (!from || !to) return 0;
    const a = new Date(from);
    const b = new Date(to);
    return Math.max(0, Math.round((b.getTime() - a.getTime()) / 86400000) + 1);
  }, [from, to]);

  const invalid = preset === "custom" && (!customFrom || !customTo || new Date(customTo) < new Date(customFrom));
  const exportUrl = invalid
    ? "#"
    : api.ganttExportUrl({ from, to, importance: IMPORTANCE_PARAM[importance] });

  return (
    <div className="relative" ref={ref}>
      <button
        className="btn-outline text-xs"
        onClick={() => setOpen((v) => !v)}
        title="期間を選んで Excel 出力"
      >
        Excel出力 ▾
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-72 rounded-lg border border-surface-200 bg-white p-3 shadow-lg dark:border-surface-700 dark:bg-surface-900">
          <div className="mb-2 text-xs font-semibold text-surface-700 dark:text-surface-200">
            出力期間
          </div>
          <div className="mb-2 flex flex-wrap gap-1">
            {PRESETS.map((p) => (
              <button
                key={p.value}
                onClick={() => setPreset(p.value)}
                className={cn(
                  "rounded px-2 py-1 text-[11px] font-medium transition-colors",
                  preset === p.value
                    ? "bg-brand-600 text-white"
                    : "bg-surface-100 text-surface-700 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-200 dark:hover:bg-surface-700",
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          {preset === "custom" ? (
            <div className="mb-2 space-y-1">
              <label className="block text-[11px] text-surface-500">開始
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="mt-0.5 w-full rounded border border-surface-300 bg-white px-2 py-1 text-xs dark:border-surface-700 dark:bg-surface-950"
                />
              </label>
              <label className="block text-[11px] text-surface-500">終了
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="mt-0.5 w-full rounded border border-surface-300 bg-white px-2 py-1 text-xs dark:border-surface-700 dark:bg-surface-950"
                />
              </label>
            </div>
          ) : (
            <div className="mb-2 text-[11px] text-surface-500 dark:text-surface-400">
              {from} 〜 {to}
            </div>
          )}
          <div className="mb-2 text-[11px] text-surface-500 dark:text-surface-400">
            期間: {days} 日
            {days > 90 && (
              <span className="ml-1 text-amber-600 dark:text-amber-400">
                （日次ビューは省略されます）
              </span>
            )}
          </div>
          <div className="mb-1 text-xs font-semibold text-surface-700 dark:text-surface-200">
            重要度
          </div>
          <div className="mb-2 flex gap-1">
            {([
              { value: "all", label: "すべて" },
              { value: "high_mid", label: "高・中" },
              { value: "high", label: "高" },
            ] as const).map((o) => (
              <button
                key={o.value}
                onClick={() => setImportance(o.value)}
                className={cn(
                  "flex-1 rounded px-2 py-1 text-[11px] font-medium transition-colors",
                  importance === o.value
                    ? "bg-brand-600 text-white"
                    : "bg-surface-100 text-surface-700 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-200 dark:hover:bg-surface-700",
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
          {invalid ? (
            <div className="text-xs text-red-600">終了は開始以降の日付を指定してください</div>
          ) : (
            <a
              href={exportUrl}
              download
              onClick={() => setOpen(false)}
              className="block w-full rounded bg-brand-600 px-3 py-1.5 text-center text-xs font-medium text-white hover:bg-brand-700"
            >
              ダウンロード
            </a>
          )}
        </div>
      )}
    </div>
  );
}
