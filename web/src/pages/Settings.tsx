import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarOff,
  Check,
  Folder,
  GripVertical,
  HardDrive,
  MapPin,
  Plus,
  Power,
  Save,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { api, type ConfigDoc, type DataDirInfo, type UserMaster } from "@/lib/api";
import { normalizeCommas, splitCsv } from "@/lib/normalize";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/Toast";

type SectionId = "users" | "unregistered" | "categories" | "locations" | "holidays" | "datadir";

function isValidIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00`);
  if (isNaN(d.getTime())) return false;
  const [y, m, day] = s.split("-").map(Number);
  return d.getFullYear() === y && d.getMonth() + 1 === m && d.getDate() === day;
}

interface SectionDef {
  id: SectionId;
  label: string;
  icon: React.ReactNode;
}

export default function Settings() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["config"], queryFn: api.config.get });
  const cases = useQuery({ queryKey: ["cases"], queryFn: api.cases.list });
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const [doc, setDoc] = useState<ConfigDoc | null>(null);
  const [holidaysText, setHolidaysText] = useState("");
  const [revision, setRevision] = useState<number | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    if (q.data) {
      setDoc(structuredClone(q.data));
      setHolidaysText((q.data.holidays ?? []).join("\n"));
      setRevision(q.data.revision);
    }
  }, [q.data]);

  const save = useMutation({
    mutationFn: ({ doc, ifMatch }: { doc: ConfigDoc; ifMatch: string }) => api.config.put(doc, ifMatch),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["config"] });
      qc.invalidateQueries({ queryKey: ["me"] });
    },
  });

  const merge = useMutation({
    mutationFn: ({ alias, login }: { alias: string; login: string }) =>
      api.users.merge(alias, login),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["cases"] });
      qc.invalidateQueries({ queryKey: ["config"] });
      toast.success(`${data.replaced} 件の案件の担当表記を統合しました`);
    },
    onError: () => toast.error("統合に失敗しました"),
  });

  const unregisteredNames = useMemo(() => {
    if (!cases.data || !doc) return [];
    const loginSet = new Set(doc.users.map((u) => u.login));
    const aliasSet = new Set(doc.users.flatMap((u) => u.aliases));
    const counts = new Map<string, number>();
    for (const c of cases.data) {
      for (const a of c.assignees) {
        if (!loginSet.has(a) && !aliasSet.has(a)) {
          counts.set(a, (counts.get(a) ?? 0) + 1);
        }
      }
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  }, [cases.data, doc]);

  const handleSave = async () => {
    if (!doc || revision === null) return;
    const prev = q.data;

    const lines = holidaysText
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const badLine = lines.find((l) => !isValidIsoDate(l));
    if (badLine) {
      toast.error(`祝日マスタの日付形式が不正です:「${badLine}」（例: 2026-01-01）`);
      return;
    }
    const holidays = Array.from(new Set(lines)).sort();
    const finalDoc: ConfigDoc = { ...doc, holidays };

    try {
      const result = await save.mutateAsync({ doc: finalDoc, ifMatch: String(revision) });
      setDoc(structuredClone(result));
      setHolidaysText((result.holidays ?? []).join("\n"));
      setRevision(result.revision);
      toast.success("設定を保存しました");
      setJustSaved(true);
      window.setTimeout(() => setJustSaved(false), 2000);
    } catch (err) {
      const e = err as { status?: number; body?: { detail?: { current?: ConfigDoc } } };
      if (e?.status === 409 && e.body?.detail?.current) {
        const current = e.body.detail.current;
        setDoc(structuredClone(current));
        setHolidaysText((current.holidays ?? []).join("\n"));
        setRevision(current.revision);
        toast.error(
          "他のユーザが設定を更新しています。最新の内容を再読み込みしました。編集内容を確認して保存し直してください。",
        );
      } else {
        toast.error("保存に失敗しました");
      }
      return;
    }
    const myLogin = me.data?.username;
    if (!myLogin || !cases.data) return;
    const prevMe = prev?.users.find((u) => u.login === myLogin);
    const curMe = doc.users.find((u) => u.login === myLogin);
    if (!curMe || !curMe.display || curMe.display === curMe.login) return;
    if (prevMe && prevMe.display === curMe.display) return;
    const matching = cases.data.filter((c) => c.assignees.includes(curMe.display)).length;
    if (matching === 0) return;
    const ok = window.confirm(
      `「${curMe.display}」として登録された案件が ${matching} 件あります。\nあなたのログオン名（${myLogin}）に統合しますか？\n\n統合すると、それらの案件の担当者表記が一括で更新されます。`,
    );
    if (ok) {
      await merge.mutateAsync({ alias: curMe.display, login: myLogin });
    }
  };

  const sections: SectionDef[] = useMemo(() => {
    const base: SectionDef[] = [
      { id: "users", label: "ユーザ", icon: <Users className="h-4 w-4" /> },
    ];
    if (unregisteredNames.length > 0) {
      base.push({ id: "unregistered", label: "未登録名の統合", icon: <UserPlus className="h-4 w-4" /> });
    }
    base.push(
      { id: "categories", label: "大区分 / 小区分", icon: <Folder className="h-4 w-4" /> },
      { id: "locations", label: "作業場所", icon: <MapPin className="h-4 w-4" /> },
      { id: "holidays", label: "祝日マスタ", icon: <CalendarOff className="h-4 w-4" /> },
      { id: "datadir", label: "データ保存先", icon: <HardDrive className="h-4 w-4" /> },
    );
    return base;
  }, [unregisteredNames.length]);

  const [active, setActive] = useState<SectionId>("users");
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    const ids = sections.map((s) => s.id);
    const nodes = ids
      .map((id) => sectionRefs.current[id])
      .filter((n): n is HTMLElement => !!n);
    if (nodes.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id as SectionId);
      },
      { rootMargin: "-80px 0px -60% 0px", threshold: 0 },
    );
    nodes.forEach((n) => observer.observe(n));
    return () => observer.disconnect();
  }, [sections]);

  const scrollTo = (id: SectionId) => {
    sectionRefs.current[id]?.scrollIntoView({ behavior: "smooth", block: "start" });
    setActive(id);
  };

  if (!doc) return <div className="text-sm text-surface-500">読み込み中…</div>;

  return (
    <div className="mx-auto flex max-w-5xl gap-6">
      <aside className="hidden w-52 shrink-0 md:block">
        <div className="sticky top-24 space-y-1 rounded-lg border border-surface-200 bg-white p-2 dark:border-surface-800 dark:bg-surface-900">
          <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-surface-400">
            設定メニュー
          </div>
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => scrollTo(s.id)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors",
                active === s.id
                  ? "bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300"
                  : "text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800",
              )}
            >
              {s.icon}
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      </aside>

      <div className="min-w-0 flex-1 space-y-5">
        <div className="sticky top-0 z-20 -mt-1 flex items-center justify-between rounded-b-lg border-b border-surface-200 bg-surface-50/90 px-4 py-3 shadow-sm backdrop-blur dark:border-surface-800 dark:bg-surface-950/90">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">設定</h1>
            <p className="mt-1 text-sm text-surface-500 dark:text-surface-400">マスタの編集。保存すると全ユーザに反映されます。</p>
          </div>
          <button
            className={cn(
              "btn-primary min-w-[9rem] justify-center transition-colors",
              justSaved && "!bg-emerald-600 hover:!bg-emerald-600",
            )}
            onClick={handleSave}
            disabled={save.isPending || justSaved}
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
        </div>

        <section
          id="users"
          ref={(el) => { sectionRefs.current.users = el; }}
          className="scroll-mt-24"
        >
          <UsersSection
            doc={doc}
            setDoc={setDoc}
            myLogin={me.data?.username}
          />
        </section>

        {unregisteredNames.length > 0 && (
          <section
            id="unregistered"
            ref={(el) => { sectionRefs.current.unregistered = el; }}
            className="scroll-mt-24"
          >
            <UnregisteredSection
              unregisteredNames={unregisteredNames}
              users={doc.users}
              onMerge={(alias, login) => merge.mutate({ alias, login })}
              isPending={merge.isPending}
            />
          </section>
        )}

        <section
          id="categories"
          ref={(el) => { sectionRefs.current.categories = el; }}
          className="scroll-mt-24 card p-5"
        >
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Folder className="h-4 w-4" /> 大区分 / 小区分
          </h2>
          <div className="space-y-3">
            {doc.categories.map((cat, i) => (
              <div key={i} className="rounded-md border border-surface-200 p-3 dark:border-surface-800">
                <div className="flex items-center gap-2">
                  <GripVertical className="h-4 w-4 text-surface-400" />
                  <input
                    className="input flex-1 font-medium"
                    value={cat.major}
                    onChange={(e) => {
                      const c = structuredClone(doc);
                      c.categories[i].major = e.target.value;
                      setDoc(c);
                    }}
                  />
                  <button
                    className="btn-ghost text-red-600"
                    onClick={() => {
                      const c = structuredClone(doc);
                      c.categories.splice(i, 1);
                      setDoc(c);
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-2 pl-6">
                  <div className="mb-1 text-xs text-surface-500">小区分（カンマ区切り・読点「、」は自動変換）</div>
                  <input
                    className="input"
                    defaultValue={cat.minors.join(", ")}
                    onChange={(e) => {
                      const normalized = normalizeCommas(e.target.value);
                      if (normalized !== e.target.value) e.target.value = normalized;
                      const c = structuredClone(doc);
                      c.categories[i].minors = splitCsv(normalized);
                      setDoc(c);
                    }}
                  />
                </div>
              </div>
            ))}
            <button
              className="btn-outline"
              onClick={() => {
                const c = structuredClone(doc);
                c.categories.push({ major: "新しい大区分", minors: [], order: (c.categories.length + 1) * 10 });
                setDoc(c);
              }}
            >
              <Plus className="h-4 w-4" /> 大区分を追加
            </button>
          </div>
        </section>

        <section
          id="locations"
          ref={(el) => { sectionRefs.current.locations = el; }}
          className="scroll-mt-24 card p-5"
        >
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <MapPin className="h-4 w-4" /> 作業場所（カンマ区切り・読点「、」は自動変換）
          </h2>
          <input
            className="input"
            defaultValue={doc.locations.join(", ")}
            onChange={(e) => {
              const normalized = normalizeCommas(e.target.value);
              if (normalized !== e.target.value) e.target.value = normalized;
              setDoc({ ...doc, locations: splitCsv(normalized) });
            }}
            placeholder="本庁舎3F, 出先機関, 在宅 …"
          />
        </section>

        <section
          id="holidays"
          ref={(el) => { sectionRefs.current.holidays = el; }}
          className="scroll-mt-24 card p-5"
        >
          <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold">
            <CalendarOff className="h-4 w-4" /> 祝日マスタ
          </h2>
          <p className="mb-3 text-xs text-surface-500 dark:text-surface-400">
            1行に1日付（例: 2026-01-01）。未入力の場合は土日のみを除外して残日数を計算します。年末年始・祝日を毎年ここで更新してください。
          </p>
          <textarea
            className="input min-h-[160px] font-mono text-sm"
            value={holidaysText}
            onChange={(e) => setHolidaysText(e.target.value)}
            placeholder={"2026-01-01\n2026-01-02\n2026-01-03"}
            spellCheck={false}
          />
        </section>

        <section
          id="datadir"
          ref={(el) => { sectionRefs.current.datadir = el; }}
          className="scroll-mt-24"
        >
          <DataDirSection />
        </section>
      </div>
    </div>
  );
}

function DataDirSection() {
  const toast = useToast();
  const info = useQuery({ queryKey: ["system-data-dir"], queryFn: api.system.getDataDir });
  const [newPath, setNewPath] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [restartOpen, setRestartOpen] = useState<{ newPath: string } | null>(null);
  const [shutdownDone, setShutdownDone] = useState(false);

  const update = useMutation({
    mutationFn: (path: string) => api.system.updateDataDir(path),
    onSuccess: (res) => {
      setConfirmOpen(false);
      setRestartOpen({ newPath: res.new_path });
      setNewPath("");
    },
    onError: (e: unknown) => {
      setConfirmOpen(false);
      const msg =
        (e as { body?: { detail?: string } })?.body?.detail ??
        "保存先の変更に失敗しました";
      toast.error(msg);
    },
  });

  const doShutdown = () => {
    setShutdownDone(true);
    setRestartOpen(null);
    api.shutdown().catch(() => undefined);
  };

  const data: DataDirInfo | undefined = info.data;
  const trimmed = newPath.trim();
  const canSubmit =
    !!data?.can_change && trimmed.length > 0 && trimmed !== data.current && !update.isPending;

  return (
    <div className="card p-5">
      <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold">
        <HardDrive className="h-4 w-4" /> データ保存先
      </h2>
      <p className="mb-3 text-xs text-surface-500 dark:text-surface-400">
        案件データが保存されているフォルダです。共有ドライブのパスが移動・変更された場合にここから差し替えできます。
      </p>

      {info.isLoading && <div className="text-sm text-surface-500">読み込み中…</div>}
      {data && (
        <>
          <div className="mb-3 rounded-md border border-surface-200 bg-surface-50 p-3 text-sm dark:border-surface-800 dark:bg-surface-900">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-surface-500">
              現在の保存先
            </div>
            <div className="mt-1 font-mono break-all text-surface-800 dark:text-surface-100">
              {data.current}
            </div>
            {data.config_bat_path && (
              <div className="mt-2 text-[11px] text-surface-500">
                設定ファイル: <span className="font-mono">{data.config_bat_path}</span>
              </div>
            )}
          </div>

          {!data.can_change ? (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
              開発モードで起動しているため、保存先の変更は無効です。
            </div>
          ) : (
            <>
              <div className="mb-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <div className="space-y-1">
                  <div>
                    <strong>変更する前に、他のメンバーにも必ず新しい保存先を共有してください。</strong>
                    メンバー間で保存先がずれるとデータが分裂します。
                  </div>
                  <div>
                    既存のデータは自動では移動されません。必要に応じて、エクスプローラーで旧フォルダの内容を新フォルダにコピーしてから切り替えてください。
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-surface-600 dark:text-surface-300">
                  新しい保存先（フルパス）
                </label>
                <input
                  className="input font-mono text-sm"
                  placeholder="例: K:\TNDem-data"
                  value={newPath}
                  onChange={(e) => setNewPath(e.target.value)}
                  spellCheck={false}
                />
                <div className="flex justify-end">
                  <button
                    className="btn-primary"
                    disabled={!canSubmit}
                    onClick={() => setConfirmOpen(true)}
                  >
                    保存先を変更
                  </button>
                </div>
              </div>
            </>
          )}
        </>
      )}

      {confirmOpen && data && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
          onClick={() => !update.isPending && setConfirmOpen(false)}
        >
          <div className="card w-full max-w-lg p-6" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              <h3 className="text-lg font-semibold">保存先を変更しますか？</h3>
            </div>
            <div className="space-y-2 text-sm text-surface-600 dark:text-surface-300">
              <div>
                <div className="text-xs text-surface-500">旧</div>
                <div className="font-mono break-all">{data.current}</div>
              </div>
              <div>
                <div className="text-xs text-surface-500">新</div>
                <div className="font-mono break-all">{trimmed}</div>
              </div>
              <p className="text-xs text-surface-500 dark:text-surface-400">
                反映には TNDem の再起動が必要です。他のメンバーにも同じパスを設定してもらう必要があります。
              </p>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                className="btn-ghost"
                onClick={() => setConfirmOpen(false)}
                disabled={update.isPending}
              >
                キャンセル
              </button>
              <button
                className="btn-primary"
                onClick={() => update.mutate(trimmed)}
                disabled={update.isPending}
                autoFocus
              >
                {update.isPending ? "変更中…" : "変更する"}
              </button>
            </div>
          </div>
        </div>
      )}

      {restartOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="card w-full max-w-lg p-6">
            <div className="mb-3 flex items-center gap-2">
              <Check className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-lg font-semibold">保存先を変更しました</h3>
            </div>
            <div className="space-y-2 text-sm text-surface-600 dark:text-surface-300">
              <div>
                <div className="text-xs text-surface-500">新しい保存先</div>
                <div className="font-mono break-all">{restartOpen.newPath}</div>
              </div>
              <p>
                反映するには TNDem を再起動してください。「今すぐ終了」を押すとサーバを停止します。
                その後デスクトップのショートカット等から再起動してください。
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-400">
                ※ 他のメンバーの TNDem にも同じパスを設定してもらってください。
              </p>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button className="btn-ghost" onClick={() => setRestartOpen(null)}>
                あとで
              </button>
              <button
                className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700"
                onClick={doShutdown}
              >
                <Power className="mr-1 inline h-4 w-4" />
                今すぐ終了
              </button>
            </div>
          </div>
        </div>
      )}

      {shutdownDone && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="card w-full max-w-md p-6 text-center">
            <h3 className="mb-2 text-lg font-semibold">TNDem を終了しました</h3>
            <p className="text-sm text-surface-600 dark:text-surface-400">
              このタブは手動で閉じてください。TNDem を再起動すると新しい保存先で起動します。
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function UsersSection({
  doc,
  setDoc,
  myLogin,
}: {
  doc: ConfigDoc;
  setDoc: (d: ConfigDoc) => void;
  myLogin?: string;
}) {
  const [newLogin, setNewLogin] = useState("");
  const [newDisplay, setNewDisplay] = useState("");

  const addUser = () => {
    const login = newLogin.trim();
    if (!login) return;
    if (doc.users.some((u) => u.login === login)) {
      alert("同じログオン名のユーザが既にいます。");
      return;
    }
    const c = structuredClone(doc);
    c.users.push({
      login,
      display: newDisplay.trim() || login,
      active: true,
      aliases: [],
    });
    setDoc(c);
    setNewLogin("");
    setNewDisplay("");
  };

  return (
    <div className="card p-5">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <Users className="h-4 w-4" /> ユーザ
      </h2>
      <p className="mb-3 text-xs text-surface-500 dark:text-surface-400">
        アプリを開いたユーザは自動で登録されます。表示名を設定すると、担当者欄で分かりやすく表示されます。
        <br />
        外部の担当者（このアプリを使わない人）も手動で登録できます。
      </p>

      <div className="space-y-2">
        {doc.users.length === 0 && (
          <div className="rounded-md border border-dashed border-surface-300 p-4 text-center text-xs text-surface-500 dark:border-surface-700">
            まだユーザがいません。
          </div>
        )}
        {doc.users.map((u, i) => {
          const isMe = myLogin && u.login === myLogin;
          return (
            <div
              key={u.login}
              className={
                "grid grid-cols-12 items-center gap-2 rounded-md border p-2 " +
                (isMe
                  ? "border-brand-300 bg-brand-50/50 dark:border-brand-600/40 dark:bg-brand-500/10"
                  : "border-surface-200 dark:border-surface-800")
              }
            >
              <div className="col-span-4 flex items-center gap-1.5 px-1 text-xs">
                <span className="font-mono text-surface-700 dark:text-surface-200">{u.login}</span>
                {isMe && (
                  <span className="rounded bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    あなた
                  </span>
                )}
              </div>
              <input
                className="input col-span-5 text-sm"
                placeholder="表示名"
                value={u.display}
                onChange={(e) => {
                  const c = structuredClone(doc);
                  c.users[i].display = e.target.value;
                  setDoc(c);
                }}
              />
              <label className="col-span-2 flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={u.active}
                  onChange={(e) => {
                    const c = structuredClone(doc);
                    c.users[i].active = e.target.checked;
                    setDoc(c);
                  }}
                />
                有効
              </label>
              <button
                className="btn-ghost col-span-1 text-red-600 disabled:opacity-30"
                disabled={!!isMe}
                title={isMe ? "自分自身は削除できません" : "削除"}
                onClick={() => {
                  if (!window.confirm(`${u.display || u.login} を削除しますか？\n過去の案件の担当表記はそのまま残ります。`)) return;
                  const c = structuredClone(doc);
                  c.users.splice(i, 1);
                  setDoc(c);
                }}
              >
                <Trash2 className="h-4 w-4" />
              </button>
              {u.aliases.length > 0 && (
                <div className="col-span-12 px-1 text-xs text-surface-500">
                  統合済みの別名: {u.aliases.join(", ")}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-4 rounded-md border border-dashed border-surface-300 p-3 dark:border-surface-700">
        <div className="mb-2 text-xs font-medium text-surface-600 dark:text-surface-300">
          外部担当者を手動で追加
        </div>
        <div className="flex gap-2">
          <input
            className="input flex-1 text-sm"
            placeholder="ログオン名（Windowsユーザ名）"
            value={newLogin}
            onChange={(e) => setNewLogin(e.target.value)}
          />
          <input
            className="input flex-1 text-sm"
            placeholder="表示名（任意）"
            value={newDisplay}
            onChange={(e) => setNewDisplay(e.target.value)}
          />
          <button className="btn-outline" onClick={addUser}>
            <UserPlus className="h-4 w-4" /> 追加
          </button>
        </div>
        <div className="mt-1.5 text-[11px] text-surface-500">
          外部の担当者は、ログオン名が不明なら表示名と同じにしておき、本人がアプリを開いたときに下の「未登録名の統合」で紐付けられます。
        </div>
      </div>
    </div>
  );
}

function UnregisteredSection({
  unregisteredNames,
  users,
  onMerge,
  isPending,
}: {
  unregisteredNames: { name: string; count: number }[];
  users: UserMaster[];
  onMerge: (alias: string, login: string) => void;
  isPending: boolean;
}) {
  const [selections, setSelections] = useState<Record<string, string>>({});

  return (
    <div className="card p-5">
      <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold">
        <UserPlus className="h-4 w-4" /> 未登録名の統合
      </h2>
      <p className="mb-3 text-xs text-surface-500 dark:text-surface-400">
        マスタに存在しない名前で登録された担当者です。実在するユーザと紐付けると、全案件の表記が一括で更新されます。
      </p>
      <div className="space-y-2">
        {unregisteredNames.map(({ name, count }) => {
          const sel = selections[name] ?? "";
          return (
            <div
              key={name}
              className="grid grid-cols-12 items-center gap-2 rounded-md border border-amber-200 bg-amber-50/50 p-2 text-sm dark:border-amber-500/30 dark:bg-amber-500/5"
            >
              <div className="col-span-5">
                <span className="font-medium">{name}</span>
                <span className="ml-2 text-xs text-surface-500">({count}件)</span>
              </div>
              <select
                className="input col-span-5 text-sm"
                value={sel}
                onChange={(e) => setSelections({ ...selections, [name]: e.target.value })}
              >
                <option value="">統合先ユーザを選択…</option>
                {users
                  .filter((u) => u.active)
                  .map((u) => (
                    <option key={u.login} value={u.login}>
                      {u.display || u.login} ({u.login})
                    </option>
                  ))}
              </select>
              <button
                className="btn-primary col-span-2 text-xs"
                disabled={!sel || isPending}
                onClick={() => {
                  if (!window.confirm(`「${name}」を ${sel} に統合します。よろしいですか？`)) return;
                  onMerge(name, sel);
                  setSelections({ ...selections, [name]: "" });
                }}
              >
                統合
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
