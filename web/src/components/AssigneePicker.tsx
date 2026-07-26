import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { User, UserPlus, X } from "lucide-react";
import { api, type UserMaster } from "@/lib/api";
import { cn } from "@/lib/utils";

interface Props {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  className?: string;
}

export function AssigneePicker({ value, onChange, placeholder, className }: Props) {
  const config = useQuery({ queryKey: ["config"], queryFn: api.config.get });
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const users = config.data?.users ?? [];
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const userByLogin = useMemo(() => {
    const m = new Map<string, UserMaster>();
    for (const u of users) m.set(u.login, u);
    return m;
  }, [users]);

  const displayOf = (id: string) => userByLogin.get(id)?.display || id;
  const isRegistered = (id: string) => userByLogin.has(id);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = users.filter((u) => u.active && !value.includes(u.login));
    if (!q) return base.slice(0, 20);
    return base
      .filter(
        (u) =>
          u.login.toLowerCase().includes(q) ||
          u.display.toLowerCase().includes(q) ||
          u.aliases.some((a) => a.toLowerCase().includes(q)),
      )
      .slice(0, 20);
  }, [users, value, query]);

  const add = (login: string) => {
    if (!login || value.includes(login)) return;
    onChange([...value, login]);
    setQuery("");
  };

  const remove = (id: string) => {
    onChange(value.filter((v) => v !== id));
  };

  const addFreeText = () => {
    const t = query.trim();
    if (!t) return;
    if (value.includes(t)) {
      setQuery("");
      return;
    }
    onChange([...value, t]);
    setQuery("");
  };

  const myLogin = me.data?.username;
  const canAddMe = myLogin && !value.includes(myLogin);

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <div
        className="input flex min-h-[38px] flex-wrap items-center gap-1.5 py-1.5 pr-2"
        onClick={() => {
          setOpen(true);
          inputRef.current?.focus();
        }}
      >
        {value.length === 0 && (
          <span className="pointer-events-none text-sm text-surface-400">
            {placeholder ?? "担当者を選択…"}
          </span>
        )}
        {value.map((id) => {
          const registered = isRegistered(id);
          return (
            <span
              key={id}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs",
                registered
                  ? "bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300"
                  : "bg-amber-50 text-amber-800 ring-1 ring-amber-300/70 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-500/30",
              )}
              title={registered ? `ログオン名: ${id}` : "未登録（アプリ未使用の担当者）"}
            >
              {!registered && <span className="text-[10px]">未登録</span>}
              {displayOf(id)}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  remove(id);
                }}
                className="rounded-full hover:bg-black/10 dark:hover:bg-white/10"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          );
        })}
        <input
          ref={inputRef}
          className="min-w-[100px] flex-1 bg-transparent text-sm outline-none"
          placeholder={value.length === 0 ? "" : "追加…"}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (filtered.length > 0) add(filtered[0].login);
              else if (query.trim()) addFreeText();
            } else if (e.key === "Backspace" && !query && value.length > 0) {
              remove(value[value.length - 1]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
      </div>

      {open && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-64 overflow-auto rounded-md border border-surface-200 bg-white shadow-lg dark:border-surface-700 dark:bg-surface-900">
          {canAddMe && (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-b border-surface-200 px-3 py-2 text-left text-sm hover:bg-brand-50 dark:border-surface-800 dark:hover:bg-brand-500/10"
              onClick={() => add(myLogin!)}
            >
              <User className="h-4 w-4 text-brand-600" />
              <span>自分を追加</span>
              <span className="ml-auto text-xs text-surface-500">
                {me.data?.display || myLogin}
              </span>
            </button>
          )}
          {filtered.length === 0 && !query && (
            <div className="px-3 py-3 text-xs text-surface-500">
              {users.length === 0
                ? "ユーザマスタが空です。Settings で登録してください。"
                : "他に追加できる候補がありません。"}
            </div>
          )}
          {filtered.map((u) => (
            <button
              key={u.login}
              type="button"
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-100 dark:hover:bg-surface-800"
              onClick={() => add(u.login)}
            >
              <span>{u.display || u.login}</span>
              {u.display && u.display !== u.login && (
                <span className="text-xs text-surface-400">({u.login})</span>
              )}
            </button>
          ))}
          {query.trim() && !users.some((u) => u.login === query.trim() || u.display === query.trim()) && (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-t border-surface-200 px-3 py-2 text-left text-sm text-amber-700 hover:bg-amber-50 dark:border-surface-800 dark:text-amber-300 dark:hover:bg-amber-500/10"
              onClick={addFreeText}
            >
              <UserPlus className="h-4 w-4" />
              <span>
                「<strong>{query.trim()}</strong>」を未登録名として追加
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function displayName(users: UserMaster[] | undefined, id: string): string {
  return users?.find((u) => u.login === id)?.display || id;
}

export function isUserRegistered(users: UserMaster[] | undefined, id: string): boolean {
  return !!users?.some((u) => u.login === id);
}
