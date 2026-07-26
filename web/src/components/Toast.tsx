import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

type ToastTone = "success" | "error" | "info";

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
  durationMs: number;
}

interface ToastAPI {
  show: (message: string, opts?: { tone?: ToastTone; durationMs?: number }) => void;
  success: (message: string, durationMs?: number) => void;
  error: (message: string, durationMs?: number) => void;
  info: (message: string, durationMs?: number) => void;
}

const ToastContext = createContext<ToastAPI | null>(null);

let globalShow: ToastAPI["show"] | null = null;

export function toast(message: string, opts?: { tone?: ToastTone; durationMs?: number }) {
  globalShow?.(message, opts);
}
toast.success = (m: string, d?: number) => globalShow?.(m, { tone: "success", durationMs: d });
toast.error = (m: string, d?: number) => globalShow?.(m, { tone: "error", durationMs: d });
toast.info = (m: string, d?: number) => globalShow?.(m, { tone: "info", durationMs: d });

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const show: ToastAPI["show"] = useCallback((message, opts) => {
    const id = Date.now() + Math.random();
    const durationMs = opts?.durationMs ?? 2500;
    setItems((prev) => [...prev, { id, message, tone: opts?.tone ?? "info", durationMs }]);
    window.setTimeout(() => {
      setItems((prev) => prev.filter((t) => t.id !== id));
    }, durationMs);
  }, []);

  useEffect(() => {
    globalShow = show;
    return () => {
      if (globalShow === show) globalShow = null;
    };
  }, [show]);

  const api: ToastAPI = {
    show,
    success: (m, d) => show(m, { tone: "success", durationMs: d }),
    error: (m, d) => show(m, { tone: "error", durationMs: d }),
    info: (m, d) => show(m, { tone: "info", durationMs: d }),
  };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed right-4 top-4 z-[100] flex w-80 flex-col gap-2">
        {items.map((t) => (
          <ToastCard
            key={t.id}
            item={t}
            onClose={() => setItems((prev) => prev.filter((x) => x.id !== t.id))}
          />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastAPI {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be inside ToastProvider");
  return ctx;
}

function ToastCard({ item, onClose }: { item: ToastItem; onClose: () => void }) {
  const icon =
    item.tone === "success" ? (
      <CheckCircle2 className="h-5 w-5" />
    ) : item.tone === "error" ? (
      <AlertTriangle className="h-5 w-5" />
    ) : (
      <Info className="h-5 w-5" />
    );
  const tones: Record<ToastTone, string> = {
    success: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200",
    error: "border-red-300 bg-red-50 text-red-900 dark:border-red-500/40 dark:bg-red-500/15 dark:text-red-200",
    info: "border-brand-300 bg-brand-50 text-brand-900 dark:border-brand-500/40 dark:bg-brand-500/15 dark:text-brand-200",
  };
  return (
    <div
      className={cn(
        "pointer-events-auto relative flex items-start gap-2 overflow-hidden rounded-lg border px-3 py-2.5 shadow-lg ring-1 ring-black/5 animate-[toast-in_0.2s_ease-out]",
        tones[item.tone],
      )}
    >
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="flex-1 text-sm font-medium">{item.message}</div>
      <button
        type="button"
        onClick={onClose}
        className="shrink-0 rounded p-0.5 opacity-60 hover:opacity-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
      <div
        className="absolute bottom-0 left-0 h-0.5 bg-current opacity-30"
        style={{
          animation: `toast-progress ${item.durationMs}ms linear forwards`,
        }}
      />
    </div>
  );
}
