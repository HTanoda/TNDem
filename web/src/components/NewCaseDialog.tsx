import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, X } from "lucide-react";
import { api, type Importance } from "@/lib/api";
import { cn, validateDateRange } from "@/lib/utils";
import { AssigneePicker } from "@/components/AssigneePicker";

export default function NewCaseDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const config = useQuery({ queryKey: ["config"], queryFn: api.config.get });
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const today = new Date();
  const fy = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;

  const [form, setForm] = useState({
    title: "",
    major_category: "",
    minor_category: "",
    location: "",
    deadline: "",
    start_date: "",
    assignees: [] as string[],
    fiscal_year: fy,
    importance: "中" as Importance,
  });

  useEffect(() => {
    if (me.data?.username && form.assignees.length === 0) {
      setForm((f) => (f.assignees.length === 0 ? { ...f, assignees: [me.data!.username] } : f));
    }
  }, [me.data]);

  const create = useMutation({
    mutationFn: () =>
      api.cases.create({
        ...form,
        assignees: form.assignees,
        deadline: form.deadline || null,
        start_date: form.start_date || null,
      } as any),
    onSuccess: ({ data }) => {
      qc.invalidateQueries({ queryKey: ["cases"] });
      nav(`/cases/${data.id}`);
    },
  });

  const dateError = validateDateRange(form.start_date, form.deadline);

  const majorOptions = config.data?.categories.map((c) => c.major) ?? [];
  const minorOptions = config.data?.categories.find((c) => c.major === form.major_category)?.minors ?? [];
  const locationOptions = config.data?.locations ?? [];

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div className="card w-full max-w-lg p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold">新規案件</h3>
          <button className="btn-ghost" onClick={onClose}><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-3">
          <Field label="案件名称 *">
            <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} autoFocus />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="大区分">
              <input className="input" list="majors" value={form.major_category} onChange={(e) => setForm({ ...form, major_category: e.target.value, minor_category: "" })} placeholder="例: 予算" />
              <datalist id="majors">
                {majorOptions.map((m) => <option key={m} value={m} />)}
              </datalist>
            </Field>
            <Field label="小区分">
              <input className="input" list="minors" value={form.minor_category} onChange={(e) => setForm({ ...form, minor_category: e.target.value })} placeholder="例: 当初予算" />
              <datalist id="minors">
                {minorOptions.map((m) => <option key={m} value={m} />)}
              </datalist>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="開始日">
              <input
                type="date"
                className={"input" + (dateError ? " border-red-400 focus:border-red-500" : "")}
                value={form.start_date}
                onChange={(e) => setForm({ ...form, start_date: e.target.value })}
              />
            </Field>
            <Field label="締切">
              <input
                type="date"
                className={"input" + (dateError ? " border-red-400 focus:border-red-500" : "")}
                value={form.deadline}
                onChange={(e) => setForm({ ...form, deadline: e.target.value })}
              />
            </Field>
          </div>
          {dateError && (
            <div className="flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400">
              <AlertTriangle className="h-3.5 w-3.5" /> {dateError}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="作業場所">
              <input
                className="input"
                list="locations"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                placeholder="例: 本庁舎3F"
              />
              <datalist id="locations">
                {locationOptions.map((l) => <option key={l} value={l} />)}
              </datalist>
            </Field>
            <Field label="重要度">
              <select
                className={cn(
                  "input",
                  form.importance === "高" && "font-semibold text-red-600 dark:text-red-400",
                )}
                value={form.importance}
                onChange={(e) => setForm({ ...form, importance: e.target.value as Importance })}
              >
                <option value="高">高</option>
                <option value="中">中</option>
                <option value="低">低</option>
              </select>
            </Field>
          </div>
          <Field label="担当者" as="div">
            <AssigneePicker
              value={form.assignees}
              onChange={(next) => setForm({ ...form, assignees: next })}
              placeholder="自分が自動的に入ります。変更する場合はチップを×で削除。"
            />
          </Field>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-outline" onClick={onClose}>キャンセル</button>
          <button
            className="btn-primary"
            disabled={!form.title || !!dateError || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? "作成中…" : "作成"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  children,
  as,
}: {
  label: string;
  children: React.ReactNode;
  // 複数の操作要素を持つウィジェット（担当者ピッカー等）では label で包むと
  // ラベル内クリックが先頭のコントロールに転送され誤操作になるため div を使う。
  as?: "label" | "div";
}) {
  const Tag = as ?? "label";
  return (
    <Tag className="block">
      <div className="mb-1 text-xs font-medium text-surface-600 dark:text-surface-300">{label}</div>
      {children}
    </Tag>
  );
}
