import { useEffect, useMemo, useState } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Archive, ArrowDownUp, ArrowLeft, Check, Clipboard, Copy, MessageSquare, Save, Trash2, Undo2 } from "lucide-react";
import { api, type Case, type Importance, type InstructionKind } from "@/lib/api";
import { cn, formatDate, validateDateRange } from "@/lib/utils";
import { StatusBadge } from "@/components/StatusBadge";
import { markRead } from "@/lib/lastRead";
import { AssigneePicker } from "@/components/AssigneePicker";
import { useToast } from "@/components/Toast";
import { Attachments } from "@/components/Attachments";
import { CaseHistory } from "@/components/CaseHistory";

export default function CaseDetail() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const loc = useLocation();

  // 履歴 state に from があれば「戻る」はそこへ。無ければ document.referrer から推測。最終フォールバックは /cases。
  const cameFrom = (loc.state as { from?: string } | null)?.from;
  function handleBack(e: React.MouseEvent) {
    e.preventDefault();
    if (dirty && !confirm("保存されていない変更があります。移動しますか？")) return;
    if (cameFrom) {
      nav(cameFrom);
    } else if (window.history.length > 1) {
      nav(-1);
    } else {
      nav("/cases");
    }
  }

  const q = useQuery({
    queryKey: ["case", id],
    queryFn: () => api.cases.get(id),
    enabled: !!id,
  });
  const config = useQuery({ queryKey: ["config"], queryFn: api.config.get });
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const locationOptions = config.data?.locations ?? [];
  const currentUser = me.data?.username ?? "";

  const [form, setForm] = useState<Case | null>(null);
  const [baseline, setBaseline] = useState<Case | null>(null);
  const [etag, setEtag] = useState<string | null>(null);
  const [archivedYear, setArchivedYear] = useState<number | null>(null);
  const [conflict, setConflict] = useState<Case | null>(null);
  const [instrAsc, setInstrAsc] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    if (q.data) {
      setForm(q.data.data);
      setBaseline(q.data.data);
      setEtag(q.data.etag);
      setArchivedYear(q.data.archivedYear);
      markRead(q.data.data.id, q.data.data.updated_at);
    }
  }, [q.data]);

  const isArchived = archivedYear !== null;

  const dirty = useMemo(() => {
    if (!form || !baseline) return false;
    return JSON.stringify(stripVolatile(form)) !== JSON.stringify(stripVolatile(baseline));
  }, [form, baseline]);

  const dateError = form ? validateDateRange(form.start_date, form.deadline) : null;

  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const save = useMutation({
    mutationFn: async () => {
      if (!form || !etag) throw new Error("not ready");
      return api.cases.update(id, form, etag);
    },
    onSuccess: ({ data, etag }) => {
      setForm(data);
      setBaseline(data);
      setEtag(etag);
      setConflict(null);
      markRead(data.id, data.updated_at);
      qc.invalidateQueries({ queryKey: ["cases"] });
      qc.invalidateQueries({ queryKey: ["case", id] });
      toast.success("案件を保存しました");
      setJustSaved(true);
      window.setTimeout(() => setJustSaved(false), 2000);
    },
    onError: (err: any) => {
      if (err?.status === 409 && err?.body?.detail?.current) {
        setConflict(err.body.detail.current as Case);
        toast.error("他のユーザが先に保存していました。変更内容を確認してください");
      } else {
        toast.error("保存に失敗しました");
      }
    },
  });

  const addInst = useMutation({
    mutationFn: ({ kind, text }: { kind: InstructionKind; text: string }) =>
      api.cases.addInstruction(id, kind, text),
    onSuccess: ({ data, etag }) => {
      setForm(data);
      setBaseline(data);
      setEtag(etag);
      markRead(data.id, data.updated_at);
      qc.invalidateQueries({ queryKey: ["cases"] });
    },
  });

  const editInst = useMutation({
    mutationFn: ({ idx, kind, text }: { idx: number; kind: InstructionKind; text: string }) =>
      api.cases.updateInstruction(id, idx, kind, text),
    onSuccess: ({ data, etag }) => {
      setForm(data);
      setBaseline(data);
      setEtag(etag);
      markRead(data.id, data.updated_at);
      qc.invalidateQueries({ queryKey: ["cases"] });
      toast.success("投稿を編集しました");
    },
    onError: (err: any) => {
      const msg = err?.body?.detail;
      toast.error(typeof msg === "string" ? msg : "編集に失敗しました");
    },
  });

  const delInst = useMutation({
    mutationFn: (idx: number) => api.cases.deleteInstruction(id, idx),
    onSuccess: ({ data, etag }) => {
      setForm(data);
      setBaseline(data);
      setEtag(etag);
      markRead(data.id, data.updated_at);
      qc.invalidateQueries({ queryKey: ["cases"] });
      toast.success("投稿を削除しました");
    },
    onError: (err: any) => {
      const msg = err?.body?.detail;
      toast.error(typeof msg === "string" ? msg : "削除に失敗しました");
    },
  });

  const cloneMut = useMutation({
    mutationFn: () => api.cases.cloneNext(id),
    onSuccess: ({ data }) => {
      qc.invalidateQueries({ queryKey: ["cases"] });
      window.location.href = `/cases/${data.id}`;
    },
  });

  const delMut = useMutation({
    mutationFn: () => api.cases.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cases"] });
      window.location.href = "/cases";
    },
  });

  const restoreMut = useMutation({
    mutationFn: () => {
      if (archivedYear == null) throw new Error("not archived");
      return api.archive.restoreCase(archivedYear, id);
    },
    onSuccess: () => {
      toast.success("アクティブ一覧に復元しました");
      qc.invalidateQueries({ queryKey: ["cases"] });
      qc.invalidateQueries({ queryKey: ["archive"] });
      qc.invalidateQueries({ queryKey: ["case", id] });
      setArchivedYear(null);
    },
    onError: () => toast.error("復元に失敗しました"),
  });

  const sortedInstructions = useMemo(() => {
    const arr = (form?.instructions ?? []).map((inst, idx) => ({ ...inst, _idx: idx }));
    arr.sort((a, b) => (instrAsc ? a.at.localeCompare(b.at) : b.at.localeCompare(a.at)));
    return arr;
  }, [form?.instructions, instrAsc]);

  if (q.isLoading) return <div className="text-sm text-surface-500">読み込み中…</div>;
  if (!form) return <div className="text-sm text-surface-500">案件が見つかりません。</div>;

  const updateStatus = (s: Case["status"]) => {
    setForm((prev) => {
      if (!prev) return prev;
      let pct = prev.progress_pct;
      if (s === "完了") pct = 100;
      else if (prev.status === "完了" && pct === 100) pct = 90;
      return { ...prev, status: s, progress_pct: pct };
    });
  };

  const updateProgress = (pct: number) => {
    setForm((prev) => {
      if (!prev) return prev;
      let status = prev.status;
      if (pct >= 100) status = "完了";
      else if (prev.status === "完了" && pct < 100) status = "進行中";
      else if (pct > 0 && prev.status === "未着手") status = "進行中";
      return { ...prev, progress_pct: Math.max(0, Math.min(100, pct)), status };
    });
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center gap-2">
        <button onClick={handleBack} className="btn-ghost">
          <ArrowLeft className="h-4 w-4" /> 戻る
        </button>
        {dirty && !isArchived && (
          <span className="chip bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
            未保存の変更あり
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {isArchived ? (
            <button
              className="btn-primary"
              onClick={() => {
                if (confirm("この案件をアクティブ一覧に戻しますか？")) restoreMut.mutate();
              }}
              disabled={restoreMut.isPending}
            >
              <Undo2 className="h-4 w-4" /> アクティブに戻す
            </button>
          ) : (
            <>
              <button
                className="btn-outline"
                onClick={() => copyCaseName(form, toast)}
                title="「YYYYMMDD_【MMDD〆】案件名称」形式でクリップボードにコピー（フォルダ名などに使える）"
              >
                <Clipboard className="h-4 w-4" /> 案件名コピー
              </button>
              {form.is_template && (
                <button
                  className="btn-outline"
                  onClick={() => cloneMut.mutate()}
                  disabled={cloneMut.isPending}
                  title="この定期案件を翌年度に 1 件だけ複製します"
                >
                  <Copy className="h-4 w-4" /> 翌年度に複製
                </button>
              )}
              <button
                className="btn-outline text-red-600 hover:text-red-700"
                onClick={() => {
                  if (confirm("この案件を削除しますか？")) delMut.mutate();
                }}
              >
                <Trash2 className="h-4 w-4" /> 削除
              </button>
              <button
                className={cn(
                  "btn-primary min-w-[9rem] justify-center transition-colors",
                  justSaved && "!bg-emerald-600 hover:!bg-emerald-600",
                )}
                onClick={() => save.mutate()}
                disabled={save.isPending || justSaved || !dirty || !!dateError}
                title={dateError ?? undefined}
              >
                {save.isPending ? (
                  <>
                    <Save className="h-4 w-4 animate-pulse" /> 保存中…
                  </>
                ) : justSaved ? (
                  <>
                    <Check className="h-4 w-4" /> 保存しました
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" /> 保存
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>

      {isArchived && (
        <div className="card border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
          <div className="flex items-start gap-2 text-amber-900 dark:text-amber-200">
            <Archive className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-semibold">アーカイブ済み案件 ({archivedYear} 年度)</div>
              <div className="mt-0.5 text-xs text-amber-800 dark:text-amber-200/80">
                閲覧のみ可能です。編集・コメント追加・削除はできません。アクティブ一覧に戻すには上の「アクティブに戻す」を押してください。
              </div>
            </div>
          </div>
        </div>
      )}

      {conflict && (
        <div className="card border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-500/50 dark:bg-amber-500/10">
          <div className="font-semibold text-amber-900 dark:text-amber-300">編集競合が発生しました</div>
          <div className="mt-1 text-amber-800 dark:text-amber-300/90">
            他の人がこの案件を更新しています（最終更新: {formatDate(conflict.updated_at)} by {conflict.updated_by}）。
          </div>
          <div className="mt-2 flex gap-2">
            <button
              className="btn-outline"
              onClick={() => {
                setForm(conflict);
                setBaseline(conflict);
                setEtag(conflict.updated_at);
                setConflict(null);
              }}
            >
              最新を読み込む（編集内容は破棄）
            </button>
            <button className="btn-ghost" onClick={() => setConflict(null)}>閉じる</button>
          </div>
        </div>
      )}

      <fieldset disabled={isArchived} className="contents">
      <div className="card p-5">
        <div className="mb-3 flex items-start justify-between gap-3">
          <input
            className="input -ml-1 flex-1 border-transparent bg-transparent px-1 text-lg font-semibold focus:border-brand-500"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
          <StatusBadge status={form.status} />
        </div>

        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Field label="年度">
            <select
              className="input"
              value={form.fiscal_year}
              onChange={(e) => setForm({ ...form, fiscal_year: Number(e.target.value) })}
              title="この案件を計上する会計年度。日付とは独立に保持され、業務マニュアル・ガント・CSV 出力で使われます。"
            >
              {fiscalYearOptions(form.fiscal_year).map((y) => (
                <option key={y} value={y}>{y}年度</option>
              ))}
            </select>
          </Field>
          <Field label="大区分">
            <input
              className="input"
              list="cd-majors"
              value={form.major_category}
              onChange={(e) => setForm({ ...form, major_category: e.target.value, minor_category: "" })}
            />
            <datalist id="cd-majors">
              {(config.data?.categories ?? []).map((c) => (
                <option key={c.major} value={c.major} />
              ))}
            </datalist>
          </Field>
          <Field label="小区分">
            <input
              className="input"
              list="cd-minors"
              value={form.minor_category}
              onChange={(e) => setForm({ ...form, minor_category: e.target.value })}
            />
            <datalist id="cd-minors">
              {(config.data?.categories.find((c) => c.major === form.major_category)?.minors ?? []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </Field>
          <Field label="ステータス">
            <select className="input" value={form.status} onChange={(e) => updateStatus(e.target.value as Case["status"])}>
              <option>未着手</option>
              <option>進行中</option>
              <option>保留</option>
              <option>完了</option>
            </select>
          </Field>
          <Field label="重要度">
            <select
              className={cn(
                "input",
                form.importance === "高" && "font-semibold text-red-600 dark:text-red-400",
              )}
              value={form.importance ?? "中"}
              onChange={(e) => setForm({ ...form, importance: e.target.value as Importance })}
            >
              <option value="高">高</option>
              <option value="中">中</option>
              <option value="低">低</option>
            </select>
          </Field>
          <Field label="開始日">
            <input
              type="date"
              className={cn("input", dateError && "border-red-400 focus:border-red-500")}
              value={form.start_date ?? ""}
              onChange={(e) => setForm({ ...form, start_date: e.target.value || null })}
            />
          </Field>
          <Field label="締切">
            <input
              type="date"
              className={cn("input", dateError && "border-red-400 focus:border-red-500")}
              value={form.deadline ?? ""}
              onChange={(e) => setForm({ ...form, deadline: e.target.value || null })}
            />
          </Field>
          {dateError && (
            <div className="col-span-full -mt-1 flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400">
              <AlertTriangle className="h-3.5 w-3.5" /> {dateError}
            </div>
          )}
          <Field label="進捗 (%)" as="div" className="col-span-2">
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={form.progress_pct}
                onChange={(e) => updateProgress(Number(e.target.value))}
                className="h-1.5 flex-1 cursor-pointer accent-brand-600 dark:accent-brand-400"
              />
              <input
                type="number"
                min={0}
                max={100}
                className="input w-20 shrink-0"
                value={form.progress_pct}
                onChange={(e) => updateProgress(Number(e.target.value) || 0)}
              />
            </div>
            <div className="mt-2 flex gap-1.5">
              {[0, 25, 50, 75, 100].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => updateProgress(v)}
                  className={cn(
                    "rounded border px-2 py-0.5 text-xs transition-colors",
                    form.progress_pct === v
                      ? "border-brand-500 bg-brand-50 font-medium text-brand-700 dark:border-brand-400 dark:bg-brand-600/10 dark:text-brand-400"
                      : "border-surface-300 text-surface-600 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800",
                  )}
                >
                  {v}
                </button>
              ))}
            </div>
          </Field>
          <Field label="作業場所">
            <input
              className="input"
              list="detail-locations"
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
            />
            <datalist id="detail-locations">
              {locationOptions.map((l) => <option key={l} value={l} />)}
            </datalist>
          </Field>
          <Field label="担当者" as="div">
            <AssigneePicker
              value={form.assignees}
              onChange={(next) => setForm({ ...form, assignees: next })}
            />
          </Field>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field label="困りごと">
            <textarea
              className="input min-h-[72px]"
              value={form.issues}
              onChange={(e) => setForm({ ...form, issues: e.target.value })}
            />
          </Field>
          <Field label="メモ">
            <textarea
              className="input min-h-[72px]"
              value={form.memo}
              onChange={(e) => setForm({ ...form, memo: e.target.value })}
            />
          </Field>
        </div>

        <div className="mt-4 space-y-3">
          <Field label="業務マニュアル用メモ（翌年度への申し送り）">
            <textarea
              className="input min-h-[60px]"
              value={form.manual_notes}
              onChange={(e) => setForm({ ...form, manual_notes: e.target.value })}
              placeholder="例: 昨年は資料作成が遅れた。4月中旬までに骨子を固めること。"
            />
          </Field>
          <label className="flex items-start gap-2 text-sm text-surface-700 dark:text-surface-200">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-brand-600"
              checked={!!form.is_template}
              onChange={(e) => setForm({ ...form, is_template: e.target.checked })}
            />
            <span className="block">
              <span className="block font-medium">毎年実施する定期案件として登録</span>
              <span className="mt-0.5 block text-xs text-surface-500 dark:text-surface-400">
                チェックを入れると、業務マニュアル画面の「定期案件のみ翌年度へ複製」で複製対象になります（予算要求・人事評価・年次報告など毎年繰り返す業務向け）。
              </span>
            </span>
          </label>
        </div>
      </div>
      </fieldset>

      <Attachments
        caseId={id}
        attachments={form.attachments ?? []}
        users={config.data?.users}
        readOnly={isArchived}
        onChanged={async () => {
          const fresh = await api.cases.get(id);
          setForm((prev) =>
            prev
              ? { ...prev, attachments: fresh.data.attachments, updated_at: fresh.data.updated_at }
              : prev,
          );
          setBaseline((prev) =>
            prev
              ? { ...prev, attachments: fresh.data.attachments, updated_at: fresh.data.updated_at }
              : prev,
          );
          setEtag(fresh.etag);
        }}
      />

      <Thread
        instructions={sortedInstructions}
        asc={instrAsc}
        onToggleSort={() => setInstrAsc((v) => !v)}
        disabled={addInst.isPending || isArchived}
        busy={editInst.isPending || delInst.isPending}
        readOnly={isArchived}
        currentUser={currentUser}
        onSubmit={(kind, text) => addInst.mutate({ kind, text })}
        onEdit={(idx, kind, text) => editInst.mutate({ idx, kind, text })}
        onDelete={(idx) => delInst.mutate(idx)}
      />

      <CaseHistory caseId={id} />
    </div>
  );
}

function fiscalYearOptions(current: number): number[] {
  const today = new Date();
  const thisFy = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
  const set = new Set<number>();
  for (let y = thisFy - 5; y <= thisFy + 3; y++) set.add(y);
  set.add(current);
  return Array.from(set).sort((a, b) => b - a);
}

function stripVolatile(c: Case): Omit<Case, "updated_at" | "updated_by" | "instructions" | "attachments"> {
  const { updated_at, updated_by, instructions, attachments, ...rest } = c;
  void updated_at;
  void updated_by;
  void instructions;
  void attachments;
  return rest;
}

function formatYmdCompact(iso: string | null): string {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[1]}${m[2]}${m[3]}` : "";
}

function formatMdCompact(iso: string | null): string {
  if (!iso) return "";
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[1]}${m[2]}` : "";
}

function sanitizeForFilename(s: string): string {
  return s.replace(/[\\/:*?"<>|]/g, "_").trim();
}

async function copyCaseName(
  c: Case,
  toast: { success: (m: string) => void; error: (m: string) => void },
): Promise<void> {
  const ymd = formatYmdCompact(c.start_date);
  const md = formatMdCompact(c.deadline);
  const title = sanitizeForFilename(c.title || "");
  const mid = md ? `【${md}〆】` : "";
  const text = mid
    ? (ymd ? `${ymd}_` : "") + mid + title
    : [ymd, title].filter(Boolean).join("_");
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-1000px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    toast.success(`コピーしました: ${text}`);
  } catch {
    toast.error("コピーに失敗しました");
  }
}

function Field({
  label,
  children,
  as,
  className,
}: {
  label: string;
  children: React.ReactNode;
  // 複数の操作要素を持つウィジェット（担当者ピッカー等）では label で包むと
  // ラベル内クリックが先頭のコントロールに転送され誤操作になるため div を使う。
  as?: "label" | "div";
  className?: string;
}) {
  const Tag = as ?? "label";
  return (
    <Tag className={cn("block", className)}>
      <div className="mb-1 text-xs font-medium text-surface-600 dark:text-surface-300">{label}</div>
      {children}
    </Tag>
  );
}

type SortedInstruction = Case["instructions"][number] & { _idx: number };

function Thread({
  instructions,
  asc,
  onToggleSort,
  onSubmit,
  onEdit,
  onDelete,
  disabled,
  busy,
  readOnly,
  currentUser,
}: {
  instructions: SortedInstruction[];
  asc: boolean;
  onToggleSort: () => void;
  onSubmit: (kind: InstructionKind, text: string) => void;
  onEdit: (idx: number, kind: InstructionKind, text: string) => void;
  onDelete: (idx: number) => void;
  disabled: boolean;
  busy: boolean;
  readOnly?: boolean;
  currentUser: string;
}) {
  const [kind, setKind] = useState<InstructionKind>("指示");
  const [text, setText] = useState("");
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editKind, setEditKind] = useState<InstructionKind>("指示");
  const [editText, setEditText] = useState("");

  function startEdit(i: SortedInstruction) {
    setEditingIdx(i._idx);
    setEditKind(i.kind);
    setEditText(i.text);
  }
  function cancelEdit() {
    setEditingIdx(null);
    setEditText("");
  }
  function saveEdit() {
    if (editingIdx === null) return;
    const t = editText.trim();
    if (!t) return;
    onEdit(editingIdx, editKind, t);
    setEditingIdx(null);
  }

  return (
    <section className="card">
      <header className="flex items-center gap-2 border-b border-surface-200 px-4 py-3 dark:border-surface-800">
        <MessageSquare className="h-4 w-4 text-surface-500" />
        <h2 className="text-sm font-semibold">指示 / 報告</h2>
        <button className="btn-ghost ml-auto text-xs" onClick={onToggleSort} title="並び順を切替">
          <ArrowDownUp className="h-3.5 w-3.5" />
          {asc ? "古い順" : "新しい順"}
        </button>
      </header>

      {!readOnly && (
        <div className="space-y-2 px-4 py-3">
          <div className="flex items-start gap-2">
            <select className="input w-24" value={kind} onChange={(e) => setKind(e.target.value as InstructionKind)}>
              <option>指示</option>
              <option>報告</option>
              <option>メモ</option>
            </select>
            <textarea
              className="input min-h-[60px] flex-1"
              placeholder="内容を入力..."
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button
              className="btn-primary"
              disabled={!text || disabled}
              onClick={() => {
                onSubmit(kind, text);
                setText("");
              }}
            >
              投稿
            </button>
          </div>
        </div>
      )}

      <ul className="divide-y divide-surface-200 dark:divide-surface-800">
        {instructions.length === 0 && (
          <li className="px-4 py-6 text-center text-sm text-surface-500">まだ投稿はありません。</li>
        )}
        {instructions.map((i) => {
          const isMine = !readOnly && i.by === currentUser && currentUser !== "";
          const isEditing = editingIdx === i._idx;
          return (
            <li key={i._idx} className="px-4 py-3">
              <div className="mb-1 flex items-center gap-2 text-xs">
                <span className="chip bg-surface-100 dark:bg-surface-800">{i.kind}</span>
                <span className="font-medium">{i.by}</span>
                <span className="text-surface-500">{formatDate(i.at)}</span>
                {i.edited_at && (
                  <span className="text-surface-400" title={`編集: ${formatDate(i.edited_at)}`}>
                    （編集済み）
                  </span>
                )}
                {isMine && !isEditing && (
                  <div className="ml-auto flex items-center gap-1">
                    <button
                      className="btn-ghost px-1.5 py-0.5 text-xs"
                      onClick={() => startEdit(i)}
                      disabled={busy}
                      title="編集"
                    >
                      編集
                    </button>
                    <button
                      className="btn-ghost px-1.5 py-0.5 text-xs text-red-600 hover:text-red-700"
                      onClick={() => {
                        if (confirm("この投稿を削除しますか？")) onDelete(i._idx);
                      }}
                      disabled={busy}
                      title="削除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
              {isEditing ? (
                <div className="space-y-2">
                  <div className="flex items-start gap-2">
                    <select
                      className="input w-24"
                      value={editKind}
                      onChange={(e) => setEditKind(e.target.value as InstructionKind)}
                    >
                      <option>指示</option>
                      <option>報告</option>
                      <option>メモ</option>
                    </select>
                    <textarea
                      className="input min-h-[60px] flex-1"
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button className="btn-ghost text-xs" onClick={cancelEdit} disabled={busy}>
                      キャンセル
                    </button>
                    <button
                      className="btn-primary text-xs"
                      onClick={saveEdit}
                      disabled={!editText.trim() || busy}
                    >
                      保存
                    </button>
                  </div>
                </div>
              ) : (
                <div className="whitespace-pre-wrap text-sm text-surface-800 dark:text-surface-200">{i.text}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
