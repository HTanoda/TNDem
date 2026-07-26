# setup.ps1 — TNDem 初回セットアップ
# TNDem.bat から呼ばれ、初回のみ TNDem.config.bat を自動生成する。
# 利用者はテキストエディタを開く必要がない（フォルダピッカーで選ぶだけ）。

param(
    [Parameter(Mandatory = $true)]
    [string]$Root
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms | Out-Null

# --- 既定値（全庁共有ドライブ K: に統一） ---
# 管理者は配布前に K:\TNDem-data フォルダを作成しておくだけでよい。
# 別の場所を使いたい場合は「いいえ」でフォルダ選択ダイアログが開く。
$defaultDir = "K:\TNDem-data"

# --- 初回セットアップのご案内 ---
$welcome = @"
TNDem へようこそ！

最初に1つだけ設定します: データの保存場所です。

全庁共有ドライブ K:\TNDem-data を既定の保存先としてご案内します。
部署のみなさんで同じデータを共有するため、通常はそのまま「はい」で OK です。

別の場所を使いたい場合は「いいえ」でフォルダを選べます。
"@

[System.Windows.Forms.MessageBox]::Show(
    $welcome,
    "TNDem — 初回セットアップ",
    [System.Windows.Forms.MessageBoxButtons]::OK,
    [System.Windows.Forms.MessageBoxIcon]::Information
) | Out-Null

# --- 既定値を提示して確認 ---
$confirm = [System.Windows.Forms.MessageBox]::Show(
    "データ保存先の候補:`r`n`r`n    $defaultDir`r`n`r`nこのフォルダでよろしいですか？`r`n（「いいえ」で別の場所を選べます）",
    "TNDem — 保存先の確認",
    [System.Windows.Forms.MessageBoxButtons]::YesNoCancel,
    [System.Windows.Forms.MessageBoxIcon]::Question
)

if ($confirm -eq [System.Windows.Forms.DialogResult]::Cancel) {
    Write-Host "[setup] cancelled"
    exit 1
}

$selectedDir = $defaultDir

if ($confirm -eq [System.Windows.Forms.DialogResult]::No) {
    $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
    $dlg.Description = "TNDem のデータを置く親フォルダを選んでください（共有ドライブ推奨。選択フォルダの直下に TNDem-data サブフォルダを自動作成します）"
    $dlg.ShowNewFolderButton = $true
    try {
        if (Test-Path $defaultDir) { $dlg.SelectedPath = (Resolve-Path $defaultDir).Path }
    } catch { }
    if ($dlg.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) {
        Write-Host "[setup] cancelled at folder picker"
        exit 1
    }
    $picked = $dlg.SelectedPath

    # --- フォルダ名が TNDem-data (大文字小文字を区別しない) でなければ、
    #     他ファイルと混在しないよう自動的に "\TNDem-data" サブフォルダを作る ---
    $leaf = Split-Path -Leaf $picked
    if ($leaf -ieq "TNDem-data") {
        $selectedDir = $picked
    } else {
        $selectedDir = Join-Path $picked "TNDem-data"
    }
}

# --- フォルダが存在しなければ作る ---
try {
    if (-not (Test-Path $selectedDir)) {
        New-Item -ItemType Directory -Force -Path $selectedDir | Out-Null
    }
    # 書込みテスト
    $testFile = Join-Path $selectedDir ".tndem-write-test"
    "ok" | Out-File -FilePath $testFile -Encoding ascii -Force
    Remove-Item -Force $testFile
} catch {
    [System.Windows.Forms.MessageBox]::Show(
        "指定したフォルダに書き込めません:`r`n`r`n    $selectedDir`r`n`r`n別の場所を指定するか、管理者にご相談ください。",
        "TNDem — エラー",
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Error
    ) | Out-Null
    exit 1
}

# --- TNDem.config.bat を CP932 + CRLF で書き出す（cmd.exe が読める形式） ---
$configPath = Join-Path $Root "TNDem.config.bat"
$lines = @(
    '@echo off',
    'REM TNDem 初回セットアップで自動生成されたファイルです',
    'REM 保存先を変更したい場合は、TNDem.config.bat を削除してから TNDem.bat を再起動してください',
    'REM （削除するとセットアップダイアログが再び表示されます）',
    "set `"TNDEM_DATA_DIR=$selectedDir`""
)
$content = ($lines -join "`r`n") + "`r`n"
$cp932 = [System.Text.Encoding]::GetEncoding(932)
[System.IO.File]::WriteAllText($configPath, $content, $cp932)

# --- デスクトップにショートカットを作成（ico 付き） ---
$shortcutCreated = $false
$shortcutPath = $null
try {
    $desktop = [Environment]::GetFolderPath("Desktop")
    $shortcutPath = Join-Path $desktop "TNDem.lnk"
    if (-not (Test-Path $shortcutPath)) {
        $targetBat = Join-Path $Root "TNDem.bat"
        $iconPath = Join-Path $Root "TNDem.ico"
        $wsh = New-Object -ComObject WScript.Shell
        $sc = $wsh.CreateShortcut($shortcutPath)
        $sc.TargetPath = $targetBat
        $sc.WorkingDirectory = $Root
        $sc.Description = "TNDem — 進捗管理アプリ"
        $sc.WindowStyle = 7  # Minimized（bat の黒いウィンドウをタスクバーに最小化）
        if (Test-Path $iconPath) {
            $sc.IconLocation = "$iconPath,0"
        }
        $sc.Save()
        $shortcutCreated = $true
        Write-Host "[setup] created desktop shortcut: $shortcutPath"
    } else {
        Write-Host "[setup] desktop shortcut already exists: $shortcutPath"
    }
} catch {
    Write-Host "[setup] failed to create desktop shortcut: $_"
    # ショートカット作成失敗は致命的でないので続行する
}

$completeMsg = "セットアップが完了しました。`r`n`r`n  データ保存先: $selectedDir"
if ($shortcutCreated) {
    $completeMsg += "`r`n  デスクトップに TNDem のショートカットを作成しました。"
}
$completeMsg += "`r`n`r`n続けて TNDem が起動します。"

[System.Windows.Forms.MessageBox]::Show(
    $completeMsg,
    "TNDem — セットアップ完了",
    [System.Windows.Forms.MessageBoxButtons]::OK,
    [System.Windows.Forms.MessageBoxIcon]::Information
) | Out-Null

Write-Host "[setup] wrote $configPath with TNDEM_DATA_DIR=$selectedDir"
exit 0
