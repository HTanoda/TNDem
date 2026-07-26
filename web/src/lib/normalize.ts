/**
 * 全角読点・全角カンマを半角カンマに自動変換する。
 * 日本語IMEで意図せず読点が混ざった入力をフールプルーフ処理するための共通ヘルパー。
 */
export function normalizeCommas(s: string): string {
  return s.replace(/[、，]/g, ",");
}

/** カンマ区切り入力のパーサ。読点・全角カンマも許容。空要素は除去。 */
export function splitCsv(s: string): string[] {
  return s
    .split(/[,、，]/)
    .map((x) => x.trim())
    .filter(Boolean);
}
