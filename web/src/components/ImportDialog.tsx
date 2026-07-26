import { useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Download, FileText, Upload, X } from "lucide-react";
import { api, type CasesImportResult } from "@/lib/api";

type Mode = "replace" | "upsert" | "append";

const MODE_LABEL: Record<Mode, string> = {
  replace: "全件置換",
  upsert: "UPSERT (ID一致は更新・空IDは新規)",
  append: "追加のみ (ID列無視)",
};

const MODE_HELP: Record<Mode, string> = {
  replace: "CSV に存在しない既存案件は削除されます。実行前に snapshots/ にバックアップを作成します。",
  upsert: "ID 列が既存と一致する行は更新、空の行は新規追加。既存案件の削除は行いません。",
  append: "全行を新規案件として追加します。ID 列の値は無視されます。",
};

export default function ImportDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<Mode>("replace");
  const [preview, setPreview] = useState<CasesImportResult | null>(null);
  const [confirmText, setConfirmText] = useState("");

  const previewMut = useMutation({
    mutationFn: () => api.casesImport({ file: file!, mode, dryRun: true }),
    onSuccess: (r) => setPreview(r),
  });

  const runMut = useMutation({
    mutationFn: () => api.casesImport({ file: file!, mode, dryRun: false }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cases"] });
    },
  });

  const isDestructive = mode === "replace";
  const needsConfirm = isDestructive && (preview?.deleted ?? 0) > 0;
  const canExecute =
    !!file &&
    !!preview &&
    !runMut.isPending &&
    (!needsConfirm || confirmText === "置換");

  const errorRowsCsv = useMemo(() => {
    if (!preview || preview.errors.length === 0) return null;
    const header = "行,ID,列,メッセージ\r\n";
    const body = preview.errors
      .map(
        (e) =>
          `${e.row},"${e.id.replace(/"/g, '""')}","${e.field.replace(/"/g, '""')}","${e.message.replace(/"/g, '""')}"`,
      )
      .join("\r\n");
    return new Blob(["﻿" + header + body], { type: "text/csv;charset=utf-8" });
  }, [preview]);

  const result = runMut.data ?? null;
  const showResult = !!result && !result.dry_run;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="card w-full max-w-2xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold">案件 CSV インポート</h3>
          <button className="btn-ghost" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>

        {!showResult && (
          <div className="space-y-4">
            <div className="rounded-md border border-surface-200 bg-surface-50 p-3 text-xs text-surface-600 dark:border-surface-800 dark:bg-surface-900/40 dark:text-surface-400">
              <div className="mb-2 font-medium text-surface-700 dark:text-surface-200">
                テンプレート / 既存データの取得
              </div>
              <div className="flex flex-wrap gap-2">
                <a className="btn-outline text-xs" href={api.casesImportTemplateUrl()}>
                  <FileText className="h-3.5 w-3.5" /> 空テンプレートDL
                </a>
                <a className="btn-outline text-xs" href={api.casesExportForImportUrl()}>
                  <Download className="h-3.5 w-3.5" /> 現状の全案件をDL
                </a>
              </div>
              <div className="mt-2 leading-relaxed">
                列構成: <code>ID,年度,大区分,小区分,区分順序,案件名,場所,開始日,期限,ステータス,進捗(%),重要度,課題,メモ,担当,タグ,マニュアルメモ,テンプレート,テンプレート元ID</code>
                <br />
                複数値（担当・タグ）は <code>;</code>（セミコロン）区切り。日付は <code>YYYY-MM-DD</code>。
              </div>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">CSV ファイル</label>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,text/csv"
                className="input"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setPreview(null);
                  runMut.reset();
                  setConfirmText("");
                }}
              />
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">取り込みモード</label>
              <div className="space-y-1.5">
                {(["replace", "upsert", "append"] as Mode[]).map((m) => (
                  <label key={m} className="flex items-start gap-2 text-sm">
                    <input
                      type="radio"
                      name="mode"
                      checked={mode === m}
                      onChange={() => {
                        setMode(m);
                        setPreview(null);
                        setConfirmText("");
                      }}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-medium">{MODE_LABEL[m]}</div>
                      <div className="text-xs text-surface-500">{MODE_HELP[m]}</div>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                className="btn-outline"
                disabled={!file || previewMut.isPending}
                onClick={() => previewMut.mutate()}
              >
                {previewMut.isPending ? "確認中…" : "プレビュー"}
              </button>
              {previewMut.error && (
                <span className="text-xs text-red-600">
                  エラー: {String((previewMut.error as any)?.body?.detail ?? previewMut.error)}
                </span>
              )}
            </div>

            {preview && (
              <div className="rounded-md border border-surface-200 p-3 dark:border-surface-800">
                <div className="mb-2 text-sm font-medium">プレビュー結果</div>
                <ul className="space-y-0.5 text-sm">
                  <li>取り込み対象 (有効行): <b>{preview.valid_rows}</b> 件</li>
                  <li>新規作成: <b>{preview.created}</b></li>
                  <li>更新: <b>{preview.updated}</b></li>
                  {isDestructive && (
                    <li className={preview.deleted > 0 ? "text-red-600 dark:text-red-400" : ""}>
                      削除: <b>{preview.deleted}</b>
                    </li>
                  )}
                  <li className={preview.errors.length > 0 ? "text-amber-600 dark:text-amber-400" : ""}>
                    エラー行: <b>{preview.errors.length}</b>
                  </li>
                </ul>

                {preview.errors.length > 0 && (
                  <div className="mt-2 max-h-40 overflow-auto rounded border border-amber-200 bg-amber-50 p-2 text-xs dark:border-amber-900/50 dark:bg-amber-950/30">
                    <div className="mb-1 font-medium text-amber-800 dark:text-amber-300">
                      エラー行 (一部)
                    </div>
                    {preview.errors.slice(0, 10).map((e, i) => (
                      <div key={i} className="text-amber-900 dark:text-amber-200">
                        行 {e.row}: {e.field && <span className="font-mono">[{e.field}]</span>} {e.message}
                      </div>
                    ))}
                    {preview.errors.length > 10 && (
                      <div className="mt-1 text-amber-700 dark:text-amber-400">
                        … 他 {preview.errors.length - 10} 件
                      </div>
                    )}
                  </div>
                )}

                {needsConfirm && (
                  <div className="mt-3 rounded border border-red-300 bg-red-50 p-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                    <div className="mb-1 flex items-center gap-1 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>{preview.deleted} 件の既存案件が削除されます</span>
                    </div>
                    <div className="mb-1">
                      実行する場合は <code>置換</code> と入力してください。
                    </div>
                    <input
                      className="input text-sm"
                      value={confirmText}
                      onChange={(e) => setConfirmText(e.target.value)}
                      placeholder="置換"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button className="btn-outline" onClick={onClose}>
                キャンセル
              </button>
              <button
                className="btn-primary"
                disabled={!canExecute}
                onClick={() => runMut.mutate()}
              >
                <Upload className="h-4 w-4" />
                {runMut.isPending ? "取り込み中…" : "実行"}
              </button>
            </div>
          </div>
        )}

        {showResult && result && (
          <div className="space-y-3">
            <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm dark:border-emerald-900/60 dark:bg-emerald-950/30">
              <div className="mb-1 font-semibold text-emerald-800 dark:text-emerald-300">
                取り込み完了
              </div>
              <ul className="space-y-0.5 text-emerald-900 dark:text-emerald-200">
                <li>新規作成: {result.created}</li>
                <li>更新: {result.updated}</li>
                {result.mode === "replace" && <li>削除: {result.deleted}</li>}
                <li>エラー: {result.errors.length}</li>
              </ul>
              {result.snapshot_path && (
                <div className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">
                  バックアップ: <code>{result.snapshot_path}</code>
                </div>
              )}
            </div>

            {result.errors.length > 0 && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-900/50 dark:bg-amber-950/30">
                <div className="mb-2 flex items-center justify-between">
                  <div className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                    取り込めなかった行 ({result.errors.length} 件)
                  </div>
                  {errorRowsCsv && (
                    <a
                      className="btn-outline text-xs"
                      href={URL.createObjectURL(errorRowsCsv)}
                      download="import_errors.csv"
                    >
                      <Download className="h-3.5 w-3.5" /> エラー行CSV
                    </a>
                  )}
                </div>
                <div className="max-h-60 overflow-auto text-xs">
                  <table className="w-full">
                    <thead className="sticky top-0 bg-amber-100 dark:bg-amber-900/40">
                      <tr>
                        <th className="px-2 py-1 text-left">行</th>
                        <th className="px-2 py-1 text-left">ID</th>
                        <th className="px-2 py-1 text-left">列</th>
                        <th className="px-2 py-1 text-left">メッセージ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.errors.map((e, i) => (
                        <tr key={i} className="border-t border-amber-200/60 dark:border-amber-900/40">
                          <td className="px-2 py-1 tabular-nums">{e.row}</td>
                          <td className="px-2 py-1 font-mono text-[11px]">{e.id || "—"}</td>
                          <td className="px-2 py-1 font-mono text-[11px]">{e.field || "—"}</td>
                          <td className="px-2 py-1">{e.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button className="btn-primary" onClick={onClose}>
                閉じる
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
