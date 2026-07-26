import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider, QueryCache, MutationCache } from "@tanstack/react-query";
import App from "./App";
import { ToastProvider, toast } from "./components/Toast";
import ErrorBoundary from "./components/ErrorBoundary";
import "./index.css";

function describeError(err: unknown): string | null {
  if (err && typeof err === "object" && "status" in err) {
    const e = err as { status?: number; body?: any };
    const detail = e.body?.detail;
    const msg = typeof detail === "string" ? detail : detail?.message;
    if (e.status === 404) return "対象が見つかりませんでした（削除されたか権限がありません）";
    if (e.status === 409) return null; // 競合は呼び出し側で個別ハンドリング
    if (e.status === 428) return null; // If-Match 不足は内部エラー
    if (e.status && e.status >= 500) return "サーバ側でエラーが発生しました。しばらく待ってから再試行してください";
    if (msg) return String(msg);
  }
  if (err instanceof TypeError) return "サーバに接続できません。TNDem.bat が起動しているか確認してください";
  return null;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      retry: 1,
    },
  },
  queryCache: new QueryCache({
    onError: (error) => {
      const msg = describeError(error);
      if (msg) toast.error(msg);
    },
  }),
  mutationCache: new MutationCache({
    onError: (error) => {
      const msg = describeError(error);
      if (msg) toast.error(msg);
    },
  }),
});

const saved = localStorage.getItem("tndem-theme");
if (saved === "dark" || (!saved && window.matchMedia("(prefers-color-scheme: dark)").matches)) {
  document.documentElement.classList.add("dark");
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <ErrorBoundary>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </ErrorBoundary>
      </ToastProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
