import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, BookOpen, CopyPlus, Search, Undo2, X } from "lucide-react";
import { api, type CaseSummary } from "@/lib/api";
import { formatDate } from "@/lib/utils";
import { toast } from "@/components/Toast";

type Tab = "completed" | "all" | "archived";

const TAB_LABEL: Record<Tab, string> = {
  completed: "完了案件",
  all: "全案件（複製対象選択）",
  archived: "アーカイブ済み",
};

export default function Manual() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["cases"], queryFn: api.cases.list });
  const archiveYears = useQuery({ queryKey: ["archive"], queryFn: api.archive.list });
  const cases = list.data ?? [];
  const archived = archiveYears.data ?? [];

  const years = useMemo(() => {
    const set = new Set<number>();
    cases.forEach((c) => set.add(c.fiscal_year));
    archived.forEach((a) => set.add(a.fiscal_year));
    return Array.from(set).sort((a, b) => b - a);
  }, [cases, archived]);

  const [year, setYear] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("completed");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [shiftDates, setShiftDates] = useState(true);

  const currentYear = year ?? years[0] ?? new Date().getFullYear();
  const currentArchiveCount = archived.find((a) => a.fiscal_year === currentYear)?.count ?? 0;

  const archivedCases = useQuery({
    queryKey: ["archive", currentYear, "cases"],
    queryFn: () => api.archive.listCases(currentYear),
    enabled: tab === "archived",
  });

  const sourceList: CaseSummary[] = useMemo(() => {
    if (tab === "archived") return archivedCases.data ?? [];
    const yearCases = cases.filter((c) => c.fiscal_year === currentYear);
    if (tab === "completed") return yearCases.filter((c) => c.status === "完了");
    return yearCases;
  }, [tab, cases, currentYear, archivedCases.data]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sourceList;
    return sourceList.filter((c) => {
      const hay = [c.title, c.minor_category, c.major_category, ...(c.assignees ?? [])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [sourceList, query]);

  // 年度/タブ/検索が変わったら選択をリセット（表示外の ID を残さない）
  useEffect(() => {
    setSelected(new Set());
  }, [currentYear, tab]);

  // 検索で表示外になったものは選択から落とす
  useEffect(() => {
    const visibleIds = new Set(filtered.map((c) => c.id));
    setSelected((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (visibleIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [filtered]);

  const grouped = useMemo(() => {
    const map = new Map<string, CaseSummary[]>();
    for (const c of filtered) {
      const k = c.major_category || "(未分類)";
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(c);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], "ja"));
  }, [filtered]);

  const allVisibleSelected = filtered.length > 0 && filtered.every((c) => selected.has(c.id));
  const someVisibleSelected = !allVisibleSelected && filtered.some((c) => selected.has(c.id));

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (allVisibleSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(filtered.map((c) => c.id)));
    }
  }

  // ── Mutations ─────────────────────────────────────────────
  const archiveYearMut = useMutation({
    mutationFn: (fy: number) => api.archive.archiveYear(fy, "完了"),
    onSuccess: (res) => {
      toast.success(`${res.fiscal_year}年度の完了案件 ${res.moved.length}件をアーカイブしました`);
      qc.invalidateQueries({ queryKey: ["cases"] });
      qc.invalidateQueries({ queryKey: ["archive"] });
    },
    onError: () => toast.error("アーカイブに失敗しました"),
  });

  const bulkArchiveMut = useMutation({
    mutationFn: (caseIds: string[]) => api.archive.bulkArchive(currentYear, caseIds),
    onSuccess: (res) => {
      const okMsg = `${res.moved.length}件をアーカイブしました`;
      const failMsg = res.failed.length ? `（${res.failed.length}件失敗）` : "";
      if (res.failed.length) toast.error(okMsg + failMsg);
      else toast.success(okMsg);
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["cases"] });
      qc.invalidateQueries({ queryKey: ["archive"] });
    },
    onError: () => toast.error("アーカイブに失敗しました"),
  });

  const bulkRestoreMut = useMutation({
    mutationFn: (caseIds: string[]) => api.archive.bulkRestore(currentYear, caseIds),
    onSuccess: (res) => {
      const okMsg = `${res.moved.length}件を復元しました`;
      const failMsg = res.failed.length ? `（${res.failed.length}件失敗）` : "";
      if (res.failed.length) toast.error(okMsg + failMsg);
      else toast.success(okMsg);
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["cases"] });
      qc.invalidateQueries({ queryKey: ["archive"] });
      qc.invalidateQueries({ queryKey: ["archive", currentYear, "cases"] });
    },
    onError: () => toast.error("復元に失敗しました"),
  });

  const restoreSingleMut = useMutation({
    mutationFn: (caseId: string) => api.archive.restoreCase(currentYear, caseId),
    onSuccess: () => {
      toast.success("復元しました");
      qc.invalidateQueries({ queryKey: ["cases"] });
      qc.invalidateQueries({ queryKey: ["archive"] });
      qc.invalidateQueries({ queryKey: ["archive", currentYear, "cases"] });
    },
    onError: () => toast.error("復元に失敗しました"),
  });

  const duplicateMut = useMutation({
    mutationFn: (p: {
      source: number;
      target: number;
      caseIds?: string[];
      onlyTemplates?: boolean;
      shift: boolean;
    }) =>
      api.year.duplicate({
        source_fiscal_year: p.source,
        target_fiscal_year: p.target,
        case_ids: p.caseIds,
        only_templates: p.onlyTemplates,
        shift_dates: p.shift,
      }),
    onSuccess: (res) => {
      toast.success(`${res.created.length}件の案件を複製しました`);
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["cases"] });
    },
    onError: () => toast.error("複製に失敗しました"),
  });

  // ── Handlers ──────────────────────────────────────────────
  const activeCompletedCount = useMemo(
    () => cases.filter((c) => c.fiscal_year === currentYear && c.status === "完了").length,
    [cases, currentYear],
  );

  function handleArchiveAll() {
    if (activeCompletedCount === 0) {
      toast.info("この年度にアーカイブ対象の完了案件はありません");
      return;
    }
    if (
      !confirm(
        `${currentYear}年度の完了案件 ${activeCompletedCount}件をすべてアーカイブしますか？\n（アクティブ一覧から外れ、archive フォルダへ移動します。復元は可能です）`,
      )
    )
      return;
    archiveYearMut.mutate(currentYear);
  }

  function handleBulkArchive() {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    if (!confirm(`選択した ${ids.length} 件をアーカイブしますか？（添付ファイルも一緒に移動します）`)) return;
    bulkArchiveMut.mutate(ids);
  }

  function handleBulkRestore() {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    if (!confirm(`選択した ${ids.length} 件をアクティブ一覧に戻しますか？`)) return;
    bulkRestoreMut.mutate(ids);
  }

  function handleRestoreSingle(caseId: string) {
    if (!confirm("この案件をアクティブ一覧に戻しますか？")) return;
    restoreSingleMut.mutate(caseId);
  }

  function handleDuplicateAll(onlyTemplates: boolean) {
    const target = currentYear + 1;
    const sourceCount = cases.filter((c) => c.fiscal_year === currentYear).length;
    const label = onlyTemplates ? "「定期案件」としてチェックした案件のみ" : "この年度のすべての案件";
    if (!onlyTemplates && sourceCount === 0) {
      toast.info("複製対象の案件がありません");
      return;
    }
    if (
      !confirm(
        `${currentYear}年度の${label}を、${target}年度に複製しますか？\n\n・新ULIDで新規作成\n・ステータス: 未着手 / 進捗: 0 にリセット\n・日付は ${shiftDates ? "+1年シフト" : "そのまま引き継ぎ"}`,
      )
    )
      return;
    duplicateMut.mutate({
      source: currentYear,
      target,
      onlyTemplates,
      shift: shiftDates,
    });
  }

  function handleDuplicateSelected() {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    const target = currentYear + 1;
    if (
      !confirm(
        `選択した ${ids.length} 件を ${target} 年度に複製しますか？\n\n・新ULIDで新規作成\n・ステータス: 未着手 / 進捗: 0 にリセット\n・日付は ${shiftDates ? "+1年シフト" : "そのまま引き継ぎ"}`,
      )
    )
      return;
    duplicateMut.mutate({
      source: currentYear,
      target,
      caseIds: ids,
      shift: shiftDates,
    });
  }

  // ── Render ────────────────────────────────────────────────
  const busy =
    archiveYearMut.isPending ||
    bulkArchiveMut.isPending ||
    bulkRestoreMut.isPending ||
    duplicateMut.isPending ||
    restoreSingleMut.isPending;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-center gap-3">
        <BookOpen className="h-6 w-6 text-brand-600 dark:text-brand-400" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">業務マニュアル</h1>
          <p className="mt-0.5 text-sm text-surface-500 dark:text-surface-400">
            年度のアーカイブ・復元、翌年度への複製を一括／個別で行えます。
          </p>
        </div>
        <div className="ml-auto">
          <select
            className="input w-32"
            value={currentYear}
            onChange={(e) => setYear(Number(e.target.value))}
          >
            {(years.length ? years : [currentYear]).map((y) => (
              <option key={y} value={y}>
                {y}年度
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* タブ */}
      <div className="card sticky top-0 z-20 overflow-hidden">
        <div className="flex border-b border-surface-200 dark:border-surface-800">
          {(Object.keys(TAB_LABEL) as Tab[]).map((t) => {
            const active = t === tab;
            const count =
              t === "completed"
                ? activeCompletedCount
                : t === "all"
                  ? cases.filter((c) => c.fiscal_year === currentYear).length
                  : currentArchiveCount;
            return (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`flex-1 px-3 py-2.5 text-sm font-medium transition ${
                  active
                    ? "bg-brand-50 text-brand-700 border-b-2 border-brand-600 dark:bg-brand-950/40 dark:text-brand-300"
                    : "text-surface-600 hover:bg-surface-50 dark:text-surface-300 dark:hover:bg-surface-800/50"
                }`}
              >
                {TAB_LABEL[t]}{" "}
                <span className={`ml-1 text-xs ${active ? "text-brand-600 dark:text-brand-400" : "text-surface-400"}`}>
                  ({count})
                </span>
              </button>
            );
          })}
        </div>

        {/* 検索＋共通アクション */}
        <div className="flex flex-wrap items-center gap-2 border-b border-surface-200 bg-surface-50/60 p-3 dark:border-surface-800 dark:bg-surface-900/30">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-surface-400" />
            <input
              type="search"
              placeholder="案件名・小区分・担当者で絞り込み"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="input w-full pl-7 pr-7 text-sm"
            />
            {query && (
              <button
                onClick={() => setQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-surface-400 hover:bg-surface-200 hover:text-surface-700 dark:hover:bg-surface-700"
                aria-label="クリア"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {tab !== "archived" && (tab === "completed" || tab === "all") && (
            <>
              {tab === "completed" && (
                <button
                  onClick={handleArchiveAll}
                  disabled={busy || activeCompletedCount === 0}
                  className="inline-flex items-center gap-1.5 rounded border border-surface-300 bg-white px-3 py-1.5 text-xs font-medium text-surface-700 hover:bg-surface-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200 dark:hover:bg-surface-700"
                  title="この年度のすべての完了案件をアーカイブ"
                >
                  <Archive className="h-3.5 w-3.5" />
                  完了をすべてアーカイブ ({activeCompletedCount})
                </button>
              )}
              <button
                onClick={() => handleDuplicateAll(true)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded border border-surface-300 bg-white px-3 py-1.5 text-xs font-medium text-surface-700 hover:bg-surface-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200 dark:hover:bg-surface-700"
                title="案件詳細で『毎年実施する定期案件』にチェックした案件のみを翌年度に複製"
              >
                <CopyPlus className="h-3.5 w-3.5" />
                定期案件のみ {currentYear + 1} 年度へ
              </button>
              <button
                onClick={() => handleDuplicateAll(false)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CopyPlus className="h-3.5 w-3.5" />
                すべて {currentYear + 1} 年度へ
              </button>
            </>
          )}
        </div>

        {/* 一括操作バー（選択時のみ表示） */}
        {selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-brand-200 bg-brand-50 p-3 dark:border-brand-900/60 dark:bg-brand-950/40">
            <div className="text-sm font-medium text-brand-800 dark:text-brand-200">
              {selected.size} 件を選択中
            </div>
            <button
              onClick={() => setSelected(new Set())}
              className="text-xs text-brand-700 underline-offset-2 hover:underline dark:text-brand-300"
            >
              選択を解除
            </button>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              {tab !== "archived" && (
                <label className="flex items-center gap-1.5 text-xs text-surface-700 dark:text-surface-200">
                  <input
                    type="checkbox"
                    checked={shiftDates}
                    onChange={(e) => setShiftDates(e.target.checked)}
                    className="h-3.5 w-3.5"
                  />
                  日付を +1 年シフト
                </label>
              )}

              {tab === "completed" && (
                <button
                  onClick={handleBulkArchive}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded border border-surface-300 bg-white px-3 py-1.5 text-xs font-medium text-surface-700 hover:bg-surface-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200 dark:hover:bg-surface-700"
                >
                  <Archive className="h-3.5 w-3.5" />
                  選択をアーカイブ
                </button>
              )}

              {(tab === "completed" || tab === "all") && (
                <button
                  onClick={handleDuplicateSelected}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CopyPlus className="h-3.5 w-3.5" />
                  選択を {currentYear + 1} 年度に複製
                </button>
              )}

              {tab === "archived" && (
                <button
                  onClick={handleBulkRestore}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  選択を復元
                </button>
              )}
            </div>
          </div>
        )}

        {/* 全選択チェックボックス */}
        {filtered.length > 0 && (
          <div className="flex items-center gap-2 border-b border-surface-200 px-4 py-2 text-xs text-surface-500 dark:border-surface-800 dark:text-surface-400">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              ref={(el) => {
                if (el) el.indeterminate = someVisibleSelected;
              }}
              onChange={toggleAll}
              className="h-3.5 w-3.5"
              aria-label="表示中をすべて選択"
            />
            <span>
              {query
                ? `絞り込み結果 ${filtered.length} 件 (全 ${sourceList.length} 件)`
                : `全 ${filtered.length} 件`}
            </span>
          </div>
        )}
      </div>

      {/* リスト */}
      {filtered.length === 0 ? (
        <div className="card p-10 text-center text-sm text-surface-500 dark:text-surface-400">
          {tab === "archived" ? (
            currentArchiveCount === 0 ? (
              <>{currentYear}年度のアーカイブ済み案件はありません。</>
            ) : (
              <>条件に一致する案件がありません。</>
            )
          ) : tab === "completed" ? (
            activeCompletedCount === 0 ? (
              <>
                この年度の完了案件はまだありません。<br />
                案件を「完了」にするとここに蓄積され、翌年度のテンプレートとして再利用できます。
              </>
            ) : (
              <>条件に一致する案件がありません。</>
            )
          ) : (
            <>条件に一致する案件がありません。</>
          )}
        </div>
      ) : (
        grouped.map(([major, items]) => (
          <section key={major} className="card overflow-hidden">
            <header className="border-b border-surface-200 bg-surface-50 px-4 py-2.5 text-sm font-semibold dark:border-surface-800 dark:bg-surface-900/50">
              {major}{" "}
              <span className="ml-1 text-xs font-normal text-surface-400">({items.length}件)</span>
            </header>
            <ul className="divide-y divide-surface-200 dark:divide-surface-800">
              {items.map((c) => {
                const isSelected = selected.has(c.id);
                const archivedRow = tab === "archived";
                return (
                  <li
                    key={c.id}
                    className={`flex items-center gap-3 px-4 py-2.5 hover:bg-surface-50 dark:hover:bg-surface-800/40 ${
                      isSelected ? "bg-brand-50/50 dark:bg-brand-950/20" : ""
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleOne(c.id)}
                      className="h-4 w-4 shrink-0"
                      aria-label={`${c.title} を選択`}
                    />

                    {archivedRow ? (
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-surface-600 dark:text-surface-300">
                            {c.title}
                          </div>
                          <div className="mt-0.5 text-xs text-surface-500 dark:text-surface-400">
                            {c.minor_category || "—"} · 期限: {formatDate(c.deadline)}
                          </div>
                        </div>
                        <span className="text-xs text-surface-400">
                          {c.assignees.join(", ")}
                        </span>
                        <button
                          onClick={() => handleRestoreSingle(c.id)}
                          disabled={busy}
                          className="inline-flex items-center gap-1 rounded bg-surface-100 px-2 py-1 text-xs text-surface-700 hover:bg-surface-200 disabled:opacity-50 dark:bg-surface-800 dark:text-surface-200 dark:hover:bg-surface-700"
                        >
                          <Undo2 className="h-3 w-3" /> 復元
                        </button>
                      </div>
                    ) : (
                      <Link to={`/cases/${c.id}`} state={{ from: "/manual" }} className="flex min-w-0 flex-1 items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium">{c.title}</span>
                            <StatusChip status={c.status} />
                          </div>
                          <div className="mt-0.5 text-xs text-surface-500 dark:text-surface-400">
                            {c.minor_category || "—"} · 期限: {formatDate(c.deadline)}
                          </div>
                        </div>
                        <span className="text-xs text-surface-400">
                          {c.assignees.join(", ")}
                        </span>
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function StatusChip({ status }: { status: string }) {
  const cls =
    status === "完了"
      ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
      : status === "進行中"
        ? "bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300"
        : status === "保留"
          ? "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
          : "bg-surface-200 text-surface-700 dark:bg-surface-700 dark:text-surface-200";
  return (
    <span className={`inline-block shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${cls}`}>
      {status}
    </span>
  );
}
