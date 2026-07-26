# TNDem

進捗・スケジュール・タスク管理アプリ。週間スケジュール会議を代替し、完了案件を翌年度の業務マニュアルとして再利用できるようにするための軽量 Web アプリ。

## 特徴

- 共有ドライブ配置・完全イントラ動作（インターネット不要）
- 本番PCに Python/Node.js のインストール不要（Embeddable Python 同梱）
- 大区分→小区分の2階層分類、ガントチャート出力（PNG/PDF）
- Windows ログオン名で自動識別、楽観ロックによる安全な並行編集
- React + Tailwind によるモダン UI、ダーク/ライト両対応

## アーキテクチャ

```
共有ドライブ \\share\TNDem\
├── app\               配布物（全ユーザ共通・読み取りのみ）
│   ├── python-embed\  Embeddable Python + 依存パッケージ
│   ├── server\        FastAPI バックエンド
│   └── web\           ビルド済フロントエンド
├── data\              データ（全員が書込）
│   ├── cases\         {ULID}.json  1案件=1ファイル
│   ├── activity\      YYYY-MM.jsonl  指示・報告履歴
│   ├── locks\         編集ロック
│   └── config.json    マスタ（大区分/小区分/作業場所 等）
└── TNDem.bat          起動スクリプト（ダブルクリック）
```

各ユーザが `TNDem.bat` を起動すると、自PC上の localhost に FastAPI サーバが立ち、ブラウザが自動で開きます。データは共有ドライブの JSON ファイルを直接読み書きします。

## 開発環境セットアップ

### 前提
- Python 3.12+
- Node.js 20+
- PowerShell 5.1+

### バックエンド
```powershell
cd server
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8765
```

### フロントエンド
```powershell
cd web
npm install
npm run dev
```

開発時は `http://localhost:5173` (Vite) が `http://localhost:8765` (FastAPI) にプロキシします。

### テスト
```powershell
cd server
pytest
```

## 配布ビルド

### 配布フォルダ + ZIP（従来形式）
```powershell
.\scripts\build-all.ps1
# → dist\TNDem\ と dist\TNDem-<バージョン>.zip が作られる。
```

### インストーラー EXE（推奨・利用者配布形式）
```powershell
.\scripts\build-installer.ps1
# → dist\TNDem-Setup-<バージョン>.exe が作られる。
#    利用者はこの EXE をダブルクリックするだけでインストール完了。
```

ビルドには [Inno Setup 6](https://jrsoftware.org/isdl.php)（無料）の事前インストールが必要（既定: `C:\Program Files (x86)\Inno Setup 6\ISCC.exe`）。利用者の本番 PC には何もインストール不要。

## 設定

起動時の環境変数:

| 変数 | 既定値 | 説明 |
|---|---|---|
| `TNDEM_DATA_DIR` | `.\data` | データディレクトリ。本番では共有ドライブUNCパスを指定 |
| `TNDEM_PORT` | 自動 | ポート番号。衝突時は30000-39999から自動選択 |
| `TNDEM_OPEN_BROWSER` | `1` | 起動時にブラウザを開くか |

## ライセンス

MIT License — 詳細は [LICENSE](LICENSE) を参照してください。

Copyright (c) 2026 HIROKI TANODA (TND)
