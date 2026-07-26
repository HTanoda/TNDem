import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { HelpCircle, Printer } from "lucide-react";
import { api } from "@/lib/api";

type Section = {
  id: string;
  title: string;
  content: JSX.Element;
};

export default function Help() {
  const sections = useMemo<Section[]>(() => SECTIONS, []);
  const [activeId, setActiveId] = useState<string>(sections[0]?.id ?? "");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lockUntilRef = useRef<number>(0);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < lockUntilRef.current) return;
        const visible = entries.filter((e) => e.isIntersecting);
        if (visible.length > 0) {
          visible.sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
          setActiveId((visible[0].target as HTMLElement).id);
        }
      },
      { rootMargin: "-20% 0px -60% 0px", threshold: 0 },
    );
    const nodes = containerRef.current?.querySelectorAll("section[id]") ?? [];
    nodes.forEach((n) => observer.observe(n));
    return () => observer.disconnect();
  }, [sections]);

  function handleTocClick(e: React.MouseEvent<HTMLAnchorElement>, id: string) {
    e.preventDefault();
    setActiveId(id);
    lockUntilRef.current = Date.now() + 800;
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      if (history.replaceState) history.replaceState(null, "", `#${id}`);
    }
  }

  function print() {
    window.print();
  }

  return (
    <div className="mx-auto max-w-6xl">
      <style>{`
        @media print {
          aside, nav, header, button, .no-print { display: none !important; }
          main { padding: 0 !important; overflow: visible !important; }
          body, html, .card { background: #fff !important; color: #000 !important; }
          section { break-inside: avoid; page-break-inside: avoid; }
          h1, h2, h3 { color: #000 !important; }
          .help-root { max-width: none !important; }
          .help-body { border: none !important; padding: 0 !important; }
        }
      `}</style>
      <div className="help-root flex gap-6">
        <aside className="no-print sticky top-4 hidden h-[calc(100vh-6rem)] w-52 shrink-0 overflow-y-auto text-sm md:block">
          <div className="mb-2 font-semibold">目次</div>
          <ul className="space-y-0.5">
            {sections.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  onClick={(e) => handleTocClick(e, s.id)}
                  className={`block rounded px-2 py-1 transition ${activeId === s.id ? "bg-brand-50 font-medium text-brand-700 dark:bg-brand-600/10 dark:text-brand-400" : "text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800"}`}
                >
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </aside>

        <div ref={containerRef} className="min-w-0 flex-1 space-y-6">
          <div className="no-print flex items-center gap-3">
            <HelpCircle className="h-6 w-6 text-brand-600 dark:text-brand-400" />
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">ヘルプ / 利用マニュアル</h1>
              <p className="mt-0.5 text-sm text-surface-500 dark:text-surface-400">
                TNDem の基本操作と FAQ。印刷すれば PDF 版として保存できます。
              </p>
            </div>
            <div className="ml-auto">
              <button
                onClick={print}
                className="inline-flex items-center gap-1.5 rounded border border-surface-300 bg-white px-3 py-1.5 text-xs font-medium text-surface-700 hover:bg-surface-50 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200 dark:hover:bg-surface-700"
              >
                <Printer className="h-3.5 w-3.5" /> 印刷 / PDF 保存
              </button>
            </div>
          </div>

          <div className="help-body space-y-6 print:space-y-4">
            <h1 className="hidden text-3xl font-bold print:block">TNDem ヘルプ / 利用マニュアル</h1>
            {sections.map((s) => (
              <section id={s.id} key={s.id} className="card p-5 print:border print:shadow-none">
                <h2 className="mb-3 border-b border-surface-200 pb-2 text-lg font-semibold dark:border-surface-800">
                  {s.title}
                </h2>
                <div className="prose prose-sm max-w-none space-y-2 text-sm leading-relaxed text-surface-700 dark:prose-invert dark:text-surface-200">
                  {s.content}
                </div>
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function VersionLabel() {
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  return <>{me.data?.version || "—"}</>;
}

const SECTIONS: Section[] = [
  {
    id: "overview",
    title: "1. TNDem とは",
    content: (
      <>
        <p className="text-xs text-surface-500 dark:text-surface-400">
          バージョン <strong><VersionLabel /></strong>
        </p>
        <p>
          TNDem は、部署内の進捗管理を「案件」単位で扱うための内製アプリです。案件の登録・進捗入力・ガントチャート表示・Excel 出力・年度アーカイブ／翌年度複製・CSV 一括インポートができます。
        </p>
        <p>
          データはすべて共有ドライブ（既定 <code>K:\TNDem-data</code>）の JSON ファイルに保存され、各 PC のローカル起動で同じデータを見られます。
        </p>
      </>
    ),
  },
  {
    id: "case-basics",
    title: "2. 案件の登録・編集",
    content: (
      <>
        <ul className="list-disc pl-5">
          <li><strong>新規登録</strong>: ヘッダの「新規案件」ボタン、または案件一覧の「＋ 新規」から。タイトル・大区分・小区分・担当者・開始／期限日を設定します。</li>
          <li><strong>編集</strong>: 案件一覧からタイトルをクリックで案件詳細へ。進捗（%）・ステータス・指示／報告／メモ・作業場所を編集可能です。</li>
          <li><strong>保存</strong>: 画面下の「保存」ボタン、または Ctrl+S。保存成功でトーストが表示されます。</li>
          <li><strong>ステータス⇔進捗の同期</strong>: ステータスを「完了」にすると進捗 100%、「未着手」にすると 0% に自動で揃います（逆方向も同様）。</li>
          <li><strong>担当者</strong>: チップ式で複数選択可能。未登録の名前もそのまま使え、あとから設定画面で統合できます。</li>
          <li><strong>この案件の履歴</strong>: 案件詳細画面の下部にある「この案件の履歴」を開くと、この案件に関する作成・更新・削除・指示投稿などの操作ログを新しい順に確認できます。ステータスや期限などが変更された場合は「期限: 2026-07-01 → 2026-07-15」のように変更内容も表示されます。</li>
        </ul>
      </>
    ),
  },
  {
    id: "case-list",
    title: "3. 案件一覧・検索",
    content: (
      <>
        <ul className="list-disc pl-5">
          <li><strong>フィルタ</strong>: ステータス・担当者・「自分のみ」トグル。</li>
          <li><strong>ソート</strong>: カラムヘッダをクリック。更新日時・期限・進捗などで並び替え。</li>
          <li><strong>全文検索</strong>: タイトル・メモ・作業場所を横断検索。</li>
          <li><strong>フールプルーフ</strong>: 読点（、）は半角カンマに自動変換されます（CSV 出力時の互換性のため）。</li>
          <li><strong>残日数（営業日）</strong>: 期限までの残日数は土日・設定画面の「祝日マスタ」に登録した日を除いた営業日ベースで表示されます（例: 「あと3営業日」「2営業日超過」）。祝日マスタが未入力の場合は土日のみを除外して計算します。「CSV出力」の残日数列も同じ基準です。</li>
        </ul>
      </>
    ),
  },
  {
    id: "gantt",
    title: "4. ガントチャート",
    content: (
      <>
        <ul className="list-disc pl-5">
          <li><strong>期間表示</strong>: 日 / 週 / 月 の切替。週末は薄いグレー、今日は薄いオレンジの縦帯。</li>
          <li><strong>グルーピング</strong>: 全体 / 大区分 / 小区分 / 担当で切替可能。見出しは折りたたみ状態を記憶します。</li>
          <li><strong>バーの DnD</strong>: バーをドラッグで期間変更、両端をドラッグで開始／期限だけ変更。保存は自動。</li>
          <li><strong>遷移</strong>: 左列のタイトルをクリックで案件詳細へ。</li>
        </ul>
      </>
    ),
  },
  {
    id: "excel",
    title: "5. Excel 出力",
    content: (
      <>
        <p>ガント画面右上の「Excel 出力 ▾」から出力できます。</p>
        <ul className="list-disc pl-5">
          <li><strong>プリセット</strong>: 年度全体 / 上期 / 下期 / Q1〜Q4 / 直近 30 / 90 日 / 今後 90 日 / カスタム期間。</li>
          <li><strong>シート構成</strong>: 案件一覧 / 月次 / 週次 / 日次 / 担当別サマリ。</li>
          <li><strong>体裁</strong>: 進捗はデータバー、期限超過行は薄赤、残日数 7 日以内は黄色警告。</li>
          <li><strong>残日数（営業日）列</strong>: 案件一覧シートの残日数は、設定画面の「祝日マスタ」を反映した営業日ベースで出力されます。</li>
          <li><strong>期間上限</strong>: 800 日まで。日次シートは 90 日を超えると自動で省略されます。</li>
        </ul>
      </>
    ),
  },
  {
    id: "dashboard",
    title: "6. ダッシュボード",
    content: (
      <>
        <p>トップページでは以下のカードが表示されます。</p>
        <ul className="list-disc pl-5">
          <li><strong>今週の締切</strong>: 7 日以内に期限を迎える案件。</li>
          <li><strong>自分の案件で更新あり</strong>: 最後に閲覧した時刻以降に他メンバーが更新した案件。</li>
          <li><strong>昨年の今頃</strong>: 1 年前の同時期に動いていた案件（翌年度の業務マニュアルとして参照）。</li>
        </ul>
      </>
    ),
  },
  {
    id: "archive",
    title: "7. 年度アーカイブ",
    content: (
      <>
        <p>「業務マニュアル」画面から、過年度の案件をアーカイブできます。タブで <strong>完了案件 / 全案件 / アーカイブ済み</strong> を切替えます。</p>
        <ul className="list-disc pl-5">
          <li><strong>一括アーカイブ</strong>: 「完了案件」タブで「完了をすべてアーカイブ」を押すと、選択年度の完了案件を一気に <code>archive/&lt;年度&gt;/cases/</code> に移動します。</li>
          <li><strong>選択アーカイブ</strong>: 各行のチェックボックスで一部だけ選び「選択をアーカイブ」を押すと、その案件のみをアーカイブできます。</li>
          <li><strong>検索</strong>: 検索欄に案件名・小区分・担当者を入力するとリストを絞り込めます。</li>
          <li><strong>復元</strong>: 「アーカイブ済み」タブで個別の「復元」ボタン、または複数選択して「選択を復元」が可能です。添付ファイルも一緒に戻ります。</li>
          <li><strong>推奨運用</strong>: 年度末（3 月末）のバックアップ後に実施してください。</li>
        </ul>
      </>
    ),
  },
  {
    id: "duplicate",
    title: "8. 翌年度複製",
    content: (
      <>
        <p>同じく「業務マニュアル」画面から、案件を翌年度に複製できます。</p>
        <ul className="list-disc pl-5">
          <li><strong>全件複製</strong>: 「完了案件」「全案件」タブの右上「すべて N+1 年度へ」で、選択年度のすべての案件を複製（新 ID / 未着手 / 進捗 0 / 日付 +1 年）。</li>
          <li><strong>定期案件のみ複製</strong>: 「定期案件のみ N+1 年度へ」で、案件詳細画面の「毎年実施する定期案件として登録」にチェックを入れた案件だけを複製します。毎年繰り返す業務（例: 予算要求・人事評価・年次報告）を登録しておくと便利です。</li>
          <li><strong>選択複製</strong>: 「全案件」タブで複製したい案件のチェックボックスを ON にし「選択を N+1 年度に複製」を押すと、選んだ案件のみを翌年度に作成できます。</li>
          <li><strong>日付シフト</strong>: 一括選択バーの「日付を +1 年シフト」をオフにすると、開始日／期限をそのまま引き継いで複製します（年度途中で増設するときに便利）。</li>
          <li><strong>複製の扱い</strong>: 元案件の ID は「複製元」として記録されます。指示／報告履歴・添付ファイルはコピーされず、新しい案件として始まります。</li>
          <li><strong>推奨運用</strong>: 4 月頭に実行し、翌年度の案件ドラフトを一気に作成します。</li>
        </ul>
      </>
    ),
  },
  {
    id: "attachments",
    title: "9. 添付ファイル",
    content: (
      <>
        <p>各案件に資料ファイル（Word/Excel/PDF/画像など）を添付できます。</p>
        <ul className="list-disc pl-5">
          <li><strong>追加方法</strong>: 案件詳細画面の「添付ファイル」エリアにファイルをドラッグ＆ドロップ、または「ファイルを追加」ボタンから選択。</li>
          <li><strong>ダウンロード</strong>: 一覧のファイル名またはダウンロードアイコンをクリック。</li>
          <li><strong>削除</strong>: ゴミ箱アイコンから削除（確認ダイアログあり）。</li>
          <li><strong>サイズ上限</strong>: 1 ファイル最大 50 MB / 1 案件あたり合計 200 MB。</li>
          <li><strong>保管場所</strong>: <code>K:\TNDem-data\attachments\&lt;案件ID&gt;\</code> に保存されます。年度アーカイブ実行時には添付も <code>archive\&lt;年度&gt;\attachments\</code> に一緒に移動し、復元すれば添付も戻ります。</li>
          <li><strong>翌年度複製の扱い</strong>: 添付ファイルは複製先には引き継がれません（年度ごとの資料が混ざらないようにするため）。必要なら翌年度の案件に手動で再アップロードしてください。</li>
        </ul>
      </>
    ),
  },
  {
    id: "settings",
    title: "10. 設定（マスタ管理）",
    content: (
      <>
        <ul className="list-disc pl-5">
          <li><strong>カテゴリ</strong>: 大区分（部署内の業務カテゴリ）と小区分を編集。並び順も指定可能。</li>
          <li><strong>担当者</strong>: ユーザの表示名（漢字氏名）を登録。初ログイン時は自動登録され、あとから編集できます。</li>
          <li><strong>未登録名の統合</strong>: 案件に残っている未登録の担当者名を既存ユーザに統合するサジェストが出ます。</li>
          <li><strong>作業場所</strong>: 新規案件登録ダイアログの候補として使われます。</li>
          <li><strong>祝日マスタ</strong>: 1 行 1 日付（<code>YYYY-MM-DD</code>）で登録すると、案件一覧・ダッシュボード・Excel 出力の残日数計算から除外されます。未入力の場合は土日のみを除外します。年末年始・祝日は年度ごとに更新してください。</li>
          <li><strong>ステータス色</strong>: 既定は「未着手 / 進行中 / 保留 / 完了」。</li>
          <li><strong>設定の同時編集</strong>: 他のメンバーが先に設定を保存していた場合、上書きせずに「他のユーザが設定を更新しています」と表示して最新の内容を再読み込みします。編集していた内容を確認のうえ、もう一度保存してください。</li>
        </ul>
      </>
    ),
  },
  {
    id: "csv-import",
    title: "11. CSV 一括インポート",
    content: (
      <>
        <p>
          案件一覧画面の <strong>「CSV取込」</strong> ボタンから、表計算ソフトで編集した CSV を一括取り込みできます。新規登録だけでなく、既存案件の一括更新にも使えます。
        </p>
        <h3 className="mt-3 font-semibold">推奨フロー</h3>
        <ol className="list-decimal space-y-0.5 pl-5">
          <li>ダイアログ上部の <strong>「現状の全案件をDL」</strong> でラウンドトリップ用 CSV を取得（新規追加だけなら <strong>「空テンプレートDL」</strong>）。</li>
          <li>Excel など表計算ソフトで編集（行の追加・既存行の修正・削除したい行の除外）。</li>
          <li>同ダイアログでファイルを選択、モードを選び、<strong>「プレビュー」</strong> で件数確認。</li>
          <li><strong>「実行」</strong>。エラー行があれば結果画面に一覧表示され、エラー行のみの CSV を再ダウンロードできます。</li>
        </ol>

        <h3 className="mt-3 font-semibold">3 つの取り込みモード</h3>
        <ul className="list-disc space-y-0.5 pl-5">
          <li><strong>全件置換（既定）</strong>: CSV に書かれていない既存案件は削除されます。実行前に <code>data\snapshots\import_replace_*.zip</code> へバックアップが自動作成されるので、誤って削除した場合はそこから復元できます。削除件数 &gt; 0 のときは <code>置換</code> と入力する確認ステップが入ります。</li>
          <li><strong>UPSERT</strong>: <code>ID</code> 列が既存と一致する行は更新、空 ID の行は新規追加。既存案件の削除はしません。普段の差分編集に向いています。</li>
          <li><strong>追加のみ</strong>: 全行を新規案件として追加します（ID 列は無視）。テンプレート CSV から流し込むときに使用。</li>
        </ul>

        <h3 className="mt-3 font-semibold">CSV の列構成</h3>
        <p className="text-xs">
          ヘッダー行は次の 19 列固定。順序は変えても OK ですが、列名（日本語）は完全一致が必要です。文字コードは UTF-8 (BOM 付き) または CP932 を自動判別します。
        </p>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-surface-100 dark:bg-surface-800">
              <tr>
                <th className="px-2 py-1 text-left">列名</th>
                <th className="px-2 py-1 text-left">必須</th>
                <th className="px-2 py-1 text-left">形式・備考</th>
              </tr>
            </thead>
            <tbody className="[&_td]:border-t [&_td]:border-surface-200 [&_td]:px-2 [&_td]:py-1 dark:[&_td]:border-surface-800">
              <tr><td>ID</td><td>—</td><td>空 = 新規。UPSERT では既存案件の更新キー。追加のみモードでは無視。</td></tr>
              <tr><td>年度</td><td>○</td><td>整数（例: <code>2026</code>）</td></tr>
              <tr><td>大区分 / 小区分</td><td>—</td><td>自由文字列。<strong>設定マスタ未登録の値もそのまま登録されます。</strong></td></tr>
              <tr><td>区分順序</td><td>—</td><td>整数（既定 100）。一覧での大区分ソート順に使用。</td></tr>
              <tr><td>案件名</td><td>○</td><td>自由文字列</td></tr>
              <tr><td>場所</td><td>—</td><td>自由文字列。設定マスタ未登録でも可。</td></tr>
              <tr><td>開始日 / 期限</td><td>—</td><td><code>YYYY-MM-DD</code> または <code>YYYY/MM/DD</code>。開始日 ≤ 期限 が必須。</td></tr>
              <tr><td>ステータス</td><td>—</td><td><code>未着手</code> / <code>進行中</code> / <code>保留</code> / <code>完了</code> のみ</td></tr>
              <tr><td>進捗(%)</td><td>—</td><td>0〜100 の整数</td></tr>
              <tr><td>重要度</td><td>—</td><td><code>高</code> / <code>中</code> / <code>低</code> のみ</td></tr>
              <tr><td>課題 / メモ / マニュアルメモ</td><td>—</td><td>自由文字列。改行可（セル内改行）。</td></tr>
              <tr><td>担当 / タグ</td><td>—</td><td>複数値は <code>;</code>（セミコロン）区切り。例: <code>alice;bob</code></td></tr>
              <tr><td>テンプレート</td><td>—</td><td><code>1</code> / <code>0</code>（または <code>はい</code>/<code>いいえ</code>、<code>true</code>/<code>false</code>）</td></tr>
              <tr><td>テンプレート元ID</td><td>—</td><td>翌年度複製の系譜記録用。通常は空欄。</td></tr>
            </tbody>
          </table>
        </div>

        <h3 className="mt-3 font-semibold">バリデーションエラーの扱い</h3>
        <ul className="list-disc space-y-0.5 pl-5">
          <li>1 行ずつチェックされ、<strong>不正な行はスキップして成功分のみ取り込まれます</strong>。失敗で全件ロールバックすることはありません。</li>
          <li>結果画面に「行番号・列名・メッセージ」のテーブルが出ます。<strong>「エラー行CSV」</strong> ボタンで失敗行だけのレポートを保存できます。</li>
          <li>典型的なエラー: 開始日 &gt; 期限、進捗が 0〜100 の範囲外、年度が整数でない、ステータス／重要度が固定値以外。</li>
        </ul>

        <h3 className="mt-3 font-semibold">Excel で編集する際の注意</h3>
        <ul className="list-disc space-y-0.5 pl-5">
          <li><strong>保存形式は「CSV UTF-8 (コンマ区切り)」を推奨</strong>。通常の「CSV (コンマ区切り)」で保存すると CP932 (Shift_JIS) になりますが、TNDem は両方を自動判別するので基本的に問題ありません。ただし CP932 では絵文字・♡・㎡ など一部の特殊文字が <code>?</code> に化けるため、特殊記号を使う場合は UTF-8 で保存してください。</li>
          <li><strong>日付の自動書き換えは許容済み</strong>。Excel が <code>2026-04-01</code> を <code>2026/4/1</code> に書き戻しても、インポート側で <code>/</code> 区切りも受け付けます。</li>
          <li><strong>ID 列は壊れません</strong>。ULID は英字を含むため Excel は文字列として扱い、指数表示や桁落ちは起きません。</li>
          <li><strong>セル内改行</strong>（メモなど複数行）は Excel が自動でクオートしてくれるので、保存・再読込しても保持されます。</li>
          <li>不安な場合は最初に「現状の全案件をDL」したファイルを Excel で開いて再保存し、TNDem に取り込み直して結果が一致するか確認してください（同 ID なので件数は変わらないはず）。</li>
        </ul>

        <h3 className="mt-3 font-semibold">その他の注意点</h3>
        <ul className="list-disc space-y-0.5 pl-5">
          <li><strong>指示／報告履歴・添付ファイルは CSV の対象外</strong>です（UPSERT で既存案件を更新しても、これらは保持されます）。</li>
          <li>全件置換モードで作成されるバックアップ ZIP は <code>cases/</code> と <code>attachments/</code> を含みます。緊急復元時は TNDem を停止してから ZIP を展開して上書きしてください。</li>
          <li>未登録の担当者名がインポートされた場合、設定画面の「未登録名の統合」で既存ユーザに紐付けできます。</li>
        </ul>
      </>
    ),
  },
  {
    id: "troubleshoot",
    title: "12. よくある質問（FAQ）",
    content: (
      <>
        <ul className="list-disc pl-5">
          <li><strong>Q: 「編集の衝突（409）」が出ました</strong><br />A: 他の人が同じ案件を先に保存しています。画面に最新内容が表示されるので、必要箇所を再入力して保存してください。</li>
          <li><strong>Q: 保存先を変えたい</strong><br />A: 設定画面の「データ保存先」から新しいフォルダパスを指定してください。変更後は TNDem の再起動が必要です。<strong>他のメンバーにも同じパスを設定してもらう必要があります</strong>（メンバー間でずれるとデータが分裂します）。既存データは自動で移動されないため、必要ならエクスプローラーで事前にコピーしてください。</li>
          <li><strong>Q: 他の人の更新が見えない</strong><br />A: 設定画面の「データ保存先」で表示されるパスが、他メンバーと同じ場所（例: <code>K:\TNDem-data</code>）を指しているか確認してください。</li>
          <li><strong>Q: 画面が崩れる</strong><br />A: ブラウザのキャッシュをクリア（Ctrl+Shift+Delete）してからリロード。</li>
          <li><strong>Q: ポート競合</strong><br />A: <code>TNDem.config.bat</code> に <code>set "TNDEM_PORT=38080"</code> を追記してください。</li>
          <li><strong>Q: TNDem.bat をもう一度ダブルクリックしてしまった</strong><br />A: 問題ありません。既に起動中の場合は新しいサーバを立てず、開いている画面と同じ URL をブラウザで開くだけです。</li>
          <li><strong>Q: データを誤って消してしまった／壊れてしまった</strong><br />A: 毎日最初の起動時に <code>data\snapshots\daily_YYYYMMDD.zip</code> へ自動バックアップが作成されています（直近 14 日分を保持）。全員が TNDem を終了した状態で、ZIP 内の <code>cases\</code>・<code>attachments\</code>・<code>config.json</code> をデータフォルダに展開して上書きすると、その日の起動時点の状態に復元できます。</li>
        </ul>
      </>
    ),
  },
  {
    id: "shortcuts",
    title: "13. キーボードショートカット",
    content: (
      <>
        <ul className="list-disc pl-5">
          <li><kbd>Ctrl</kbd>+<kbd>S</kbd> — 保存（案件詳細・設定画面）</li>
          <li><kbd>Esc</kbd> — ダイアログを閉じる</li>
          <li><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Delete</kbd> — ブラウザキャッシュクリア（表示崩れ時）</li>
        </ul>
      </>
    ),
  },
  {
    id: "license",
    title: "14. ライセンス",
    content: (
      <>
        <p>
          TNDem は <strong>MIT License</strong> のもとで公開されています。商用・非商用を問わず自由に利用・複製・改変・再配布できます（著作権表示と本許諾文の同梱が条件）。
        </p>
        <pre className="mt-2 whitespace-pre-wrap rounded-md border border-surface-200 bg-surface-50 p-3 text-xs leading-relaxed text-surface-700 dark:border-surface-800 dark:bg-surface-900 dark:text-surface-300">
{`MIT License

Copyright (c) 2026 HIROKI TANODA (TND)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`}
        </pre>
        <p className="mt-2 text-xs text-surface-500 dark:text-surface-400">
          本文はインストール先の <code>LICENSE</code> ファイルと同一です。
        </p>
      </>
    ),
  },
];
