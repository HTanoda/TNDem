import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, Paperclip, Trash2, Upload, AlertCircle } from "lucide-react";
import { api, type Attachment, type ApiError, type UserMaster } from "@/lib/api";
import { cn, parseServerDateTime } from "@/lib/utils";
import { displayName } from "@/components/AssigneePicker";
import { useToast } from "@/components/Toast";

interface Props {
  caseId: string;
  attachments: Attachment[];
  users: UserMaster[] | undefined;
  onChanged: () => void;
  readOnly?: boolean;
}

function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function fmtDateTime(iso: string): string {
  const d = parseServerDateTime(iso);
  if (isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function Attachments({ caseId, attachments, users, onChanged, readOnly = false }: Props) {
  const qc = useQueryClient();
  const toast = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState<string[]>([]);

  const totalSize = attachments.reduce((sum, a) => sum + a.size, 0);

  const upload = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    for (const f of arr) {
      setUploading((prev) => [...prev, f.name]);
      try {
        await api.attachments.upload(caseId, f);
        toast.success(`「${f.name}」をアップロードしました`);
      } catch (err) {
        const e = err as ApiError;
        const detail = (e.body as any)?.detail;
        const msg = typeof detail === "string" ? detail : `「${f.name}」のアップロードに失敗しました`;
        toast.error(msg);
      } finally {
        setUploading((prev) => prev.filter((n) => n !== f.name));
      }
    }
    qc.invalidateQueries({ queryKey: ["case", caseId] });
    qc.invalidateQueries({ queryKey: ["cases"] });
    onChanged();
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files.length > 0) {
      void upload(e.dataTransfer.files);
    }
  };

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void upload(e.target.files);
      e.target.value = "";
    }
  };

  const onDelete = async (a: Attachment) => {
    if (!confirm(`添付ファイル「${a.name}」を削除しますか？`)) return;
    try {
      await api.attachments.remove(caseId, a.id);
      toast.success(`「${a.name}」を削除しました`);
      qc.invalidateQueries({ queryKey: ["case", caseId] });
      qc.invalidateQueries({ queryKey: ["cases"] });
      onChanged();
    } catch (err) {
      const e = err as ApiError;
      const detail = (e.body as any)?.detail;
      const msg = typeof detail === "string" ? detail : "削除に失敗しました";
      toast.error(msg);
    }
  };

  return (
    <section className="card p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Paperclip className="h-4 w-4" />
          添付ファイル
          <span className="ml-1 text-xs font-normal text-surface-500">
            ({attachments.length} 件 / {fmtSize(totalSize)})
          </span>
        </h3>
        {!readOnly && (
          <>
            <button
              type="button"
              className="btn-outline text-xs"
              onClick={() => fileInput.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" /> ファイルを追加
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              className="hidden"
              onChange={onPick}
            />
          </>
        )}
      </div>

      {!readOnly && (
        <div
          className={cn(
            "rounded-md border-2 border-dashed px-4 py-6 text-center text-sm transition-colors",
            dragOver
              ? "border-brand-500 bg-brand-50 text-brand-700 dark:border-brand-400 dark:bg-brand-500/10 dark:text-brand-300"
              : "border-surface-300 text-surface-500 dark:border-surface-700 dark:text-surface-400",
          )}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          ここにファイルをドラッグ＆ドロップ
          <span className="ml-2 text-xs text-surface-400">
            （または上の「ファイルを追加」ボタンから選択）
          </span>
        </div>
      )}

      {uploading.length > 0 && (
        <div className="mt-2 text-xs text-surface-500 dark:text-surface-400">
          アップロード中: {uploading.join(", ")}
        </div>
      )}

      {attachments.length === 0 ? (
        <div className="mt-3 text-xs text-surface-400">添付ファイルはありません。</div>
      ) : (
        <ul className="mt-3 divide-y divide-surface-200 dark:divide-surface-800">
          {attachments.map((a) => (
            <li key={a.id} className="flex items-center gap-3 py-2 text-sm">
              <Paperclip className="h-4 w-4 shrink-0 text-surface-400" />
              <a
                href={api.attachments.downloadUrl(caseId, a.id)}
                className="flex-1 truncate font-medium hover:underline"
                download={a.name}
              >
                {a.name}
              </a>
              <span className="shrink-0 text-xs tabular-nums text-surface-500">{fmtSize(a.size)}</span>
              <span className="hidden shrink-0 text-xs text-surface-500 sm:inline">
                {displayName(users, a.uploaded_by)}
              </span>
              <span className="hidden shrink-0 text-xs tabular-nums text-surface-400 md:inline">
                {fmtDateTime(a.uploaded_at)}
              </span>
              <a
                className="btn-ghost shrink-0"
                href={api.attachments.downloadUrl(caseId, a.id)}
                download={a.name}
                title="ダウンロード"
              >
                <Download className="h-4 w-4" />
              </a>
              {!readOnly && (
                <button
                  type="button"
                  className="btn-ghost shrink-0 text-red-600 hover:text-red-700"
                  onClick={() => onDelete(a)}
                  title="削除"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex items-start gap-1.5 text-xs text-surface-500 dark:text-surface-400">
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          1 ファイル最大 50 MB / 1 案件あたり合計 200 MB まで。アーカイブ時は添付も一緒に保管されます。
        </span>
      </div>
    </section>
  );
}
