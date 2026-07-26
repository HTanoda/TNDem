import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertOctagon, RotateCcw, Home } from "lucide-react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // 配布環境では console に出してくれるだけで十分（外部送信はしない）
    console.error("[TNDem] Uncaught error:", error, info.componentStack);
  }

  reset = () => this.setState({ error: null });

  render() {
    const err = this.state.error;
    if (!err) return this.props.children;

    return (
      <div className="mx-auto flex max-w-2xl flex-col items-center justify-center gap-4 py-16 text-center">
        <div className="grid h-16 w-16 place-items-center rounded-full bg-red-100 text-red-600 dark:bg-red-500/15 dark:text-red-400">
          <AlertOctagon className="h-8 w-8" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">画面の表示中にエラーが発生しました</h1>
        <p className="text-sm text-surface-500 dark:text-surface-400">
          作業中の入力内容が保存されていない場合は、別タブで TNDem を開き直してから保存してください。
        </p>
        <details className="w-full max-w-xl rounded-md border border-surface-200 bg-surface-50 px-3 py-2 text-left text-xs dark:border-surface-800 dark:bg-surface-900/50">
          <summary className="cursor-pointer font-medium text-surface-700 dark:text-surface-200">
            エラー詳細（管理者向け）
          </summary>
          <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all text-surface-600 dark:text-surface-400">
            {err.message}
            {err.stack && `\n\n${err.stack}`}
          </pre>
        </details>
        <div className="flex items-center gap-2">
          <button
            className="btn-outline"
            onClick={() => {
              this.reset();
              window.location.reload();
            }}
          >
            <RotateCcw className="h-4 w-4" /> 再読み込み
          </button>
          <a href="/" className="btn-primary">
            <Home className="h-4 w-4" /> ダッシュボードへ
          </a>
        </div>
      </div>
    );
  }
}
