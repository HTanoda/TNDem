import type { ActivityEntry } from "@/lib/api";
import { parseServerDateTime } from "@/lib/utils";

export const KIND_LABEL: Record<string, string> = {
  create: "作成",
  update: "更新",
  delete: "削除",
  clone: "翌年度複製",
  archive_case: "アーカイブ",
  archive_year: "年度アーカイブ",
  restore_case: "復元",
  duplicate_year: "年度複製",
  attach: "添付追加",
  attach_delete: "添付削除",
  instr_edit: "投稿編集",
  instr_delete: "投稿削除",
  指示: "指示",
  報告: "報告",
  メモ: "メモ",
};

export const KIND_COLOR: Record<string, string> = {
  create: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  update: "bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300",
  delete: "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  clone: "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
  archive_case: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  archive_year: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  restore_case: "bg-teal-100 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300",
  duplicate_year: "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
  attach: "bg-cyan-100 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300",
  attach_delete: "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  instr_edit: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  instr_delete: "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  指示: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  報告: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  メモ: "bg-surface-200 text-surface-700 dark:bg-surface-700 dark:text-surface-200",
};

/** update 系エントリの changes[].field を日本語表示に変換するためのマップ。 */
export const FIELD_LABEL: Record<string, string> = {
  fiscal_year: "年度",
  major_category: "大区分",
  minor_category: "小区分",
  category_order: "区分順序",
  title: "案件名",
  location: "場所",
  start_date: "開始日",
  deadline: "期限",
  status: "ステータス",
  progress_pct: "進捗",
  issues: "課題",
  memo: "メモ",
  assignees: "担当",
  tags: "タグ",
  importance: "重要度",
  is_template: "定期案件",
  manual_notes: "マニュアルメモ",
  template_of: "テンプレート元",
};

export function fmtDateTime(iso: string): string {
  const d = parseServerDateTime(iso);
  if (isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function summary(e: ActivityEntry): string {
  switch (e.kind) {
    case "update":
      if (e.status && e.progress_pct != null) return `${e.status} / 進捗 ${e.progress_pct}%`;
      return "内容を更新";
    case "create":
      return "案件を作成";
    case "delete":
      return "案件を削除";
    case "clone":
      return "翌年度に複製";
    case "archive_case":
      return `アーカイブへ移動${e.fiscal_year ? `（${e.fiscal_year}年度）` : ""}`;
    case "archive_year":
      return `${e.fiscal_year ?? ""}年度を一括アーカイブ${e.count != null ? `（${e.count}件）` : ""}`;
    case "restore_case":
      return `アーカイブから復元${e.fiscal_year ? `（${e.fiscal_year}年度）` : ""}`;
    case "duplicate_year":
      return `${e.source_fiscal_year ?? ""}→${e.target_fiscal_year ?? ""}年度に複製${e.count != null ? `（${e.count}件）` : ""}`;
    case "attach":
      return e.text ? `「${e.text}」を添付` : "ファイルを添付";
    case "attach_delete":
      return e.text ? `「${e.text}」を削除` : "添付ファイルを削除";
    case "instr_edit":
      return e.text ? `投稿を編集: ${e.text}` : "投稿を編集";
    case "instr_delete":
      return e.text ? `投稿を削除: ${e.text}` : "投稿を削除";
    case "指示":
    case "報告":
    case "メモ":
      return e.text || "（本文なし）";
    default:
      return e.kind;
  }
}
