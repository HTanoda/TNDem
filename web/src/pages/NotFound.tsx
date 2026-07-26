import { Link, useLocation } from "react-router-dom";
import { ArrowLeft, Home, Compass } from "lucide-react";

export default function NotFound() {
  const loc = useLocation();
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center justify-center gap-4 py-16 text-center">
      <div className="grid h-16 w-16 place-items-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
        <Compass className="h-8 w-8" />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">ページが見つかりません</h1>
      <p className="text-sm text-surface-500 dark:text-surface-400">
        お探しのページ <code className="rounded bg-surface-100 px-1.5 py-0.5 dark:bg-surface-800">{loc.pathname}</code> は存在しないか、移動された可能性があります。
      </p>
      <div className="flex items-center gap-2">
        <button className="btn-outline" onClick={() => window.history.back()}>
          <ArrowLeft className="h-4 w-4" /> 前のページに戻る
        </button>
        <Link to="/" className="btn-primary">
          <Home className="h-4 w-4" /> ダッシュボードへ
        </Link>
      </div>
    </div>
  );
}
