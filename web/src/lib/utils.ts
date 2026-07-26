import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** サーバの datetime は naive UTC。tz 情報が無い ISO 文字列は UTC として解釈する。 */
export function parseServerDateTime(iso: string): Date {
  if (!iso.includes("T") || /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(iso)) return new Date(iso);
  return new Date(iso + "Z");
}

export function formatDate(d?: string | null): string {
  if (!d) return "—";
  try {
    const date = d.includes("T") ? parseServerDateTime(d) : new Date(d);
    return date.toLocaleDateString("ja-JP", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    return d;
  }
}

export function daysUntil(deadline?: string | null): number | null {
  if (!deadline) return null;
  const d = new Date(deadline);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.round((d.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

function toDateOnly(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function toIsoDateOnly(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 土曜・日曜でなく、holidays（YYYY-MM-DD の集合）にも含まれない日を営業日とみなす。 */
export function isBusinessDay(d: Date, holidays: Set<string>): boolean {
  const day = d.getDay();
  if (day === 0 || day === 6) return false;
  if (holidays.has(toIsoDateOnly(d))) return false;
  return true;
}

/** 締切までの営業日ベースの残日数。
 *  today == deadline → 0
 *  deadline が未来 → (today, deadline] の営業日数
 *  deadline が過去 → -(( deadline, today] の営業日数)。0 件なら -1。 */
export function businessDaysUntil(deadline: string, holidays: Set<string>): number {
  const today = toDateOnly(new Date());
  const dl = toDateOnly(new Date(deadline));

  if (dl.getTime() === today.getTime()) return 0;

  if (dl.getTime() > today.getTime()) {
    let count = 0;
    const cur = new Date(today);
    while (cur.getTime() < dl.getTime()) {
      cur.setDate(cur.getDate() + 1);
      if (isBusinessDay(cur, holidays)) count++;
    }
    return count;
  }

  let n = 0;
  const cur = new Date(dl);
  while (cur.getTime() < today.getTime()) {
    cur.setDate(cur.getDate() + 1);
    if (isBusinessDay(cur, holidays)) n++;
  }
  return n === 0 ? -1 : -n;
}

/** 営業日ベース残日数の表示ラベル（完了案件やdeadline未設定は呼び出し側で別途処理）。 */
export function businessRemainLabel(n: number, isDone: boolean): string {
  if (isDone) return "完了";
  if (n === 0) return "今日";
  return n > 0 ? `あと${n}営業日` : `${-n}営業日超過`;
}

/** 営業日ベース残日数の警告色クラス（既存の暦日版と同じ閾値）。 */
export function businessRemainClass(n: number, isDone: boolean): string {
  if (isDone) return "text-surface-400";
  if (n < 0) return "text-red-600 dark:text-red-400 font-semibold";
  if (n <= 3) return "text-orange-600 dark:text-orange-400 font-semibold";
  if (n <= 7) return "text-yellow-600 dark:text-yellow-400";
  return "text-surface-400";
}

/** 開始日と締切日の大小関係を検証する。両方が入力されているときのみチェックし、
 *  start_date > deadline の場合にエラーメッセージを返す。問題なければ null。 */
export function validateDateRange(
  start?: string | null,
  deadline?: string | null,
): string | null {
  if (!start || !deadline) return null;
  if (start > deadline) return "開始日は締切日以前の日付を指定してください";
  return null;
}
