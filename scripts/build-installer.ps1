# build-installer.ps1
# dist\TNDem\ をビルドした上で Inno Setup により単一の Setup EXE を生成する。
#
# 使い方:
#   .\scripts\build-installer.ps1               # フルビルド (build-all.ps1 を実行してから ISCC)
#   .\scripts\build-installer.ps1 -SkipBuild    # 既存 dist\TNDem\ を流用して ISCC のみ実行
#   .\scripts\build-installer.ps1 -SkipWeb      # build-all.ps1 にフロント再ビルドのスキップを伝える
#   .\scripts\build-installer.ps1 -SkipEmbed    # build-all.ps1 に Embeddable Python 再取得のスキップを伝える
#
# 右クリック「PowerShellで実行」でも動くよう、エラー時にウィンドウを開いたまま停止する。
# ログは scripts\build-installer.log にも残る。

param(
    [switch]$SkipBuild,
    [switch]$SkipWeb,
    [switch]$SkipEmbed,
    [switch]$NoPause            # 自動化用途で pause を抑制
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root "dist\TNDem"
$logFile = Join-Path $PSScriptRoot "build-installer.log"

# --- ログ取得 ---
try { Stop-Transcript | Out-Null } catch {}
Start-Transcript -Path $logFile -Force | Out-Null

function Pause-IfInteractive {
    if ($NoPause) { return }
    if ($Host.Name -eq "ConsoleHost") {
        Write-Host ""
        Write-Host "(Enter キーを押すとウィンドウを閉じます)"
        Read-Host | Out-Null
    }
}

try {
    # 1) 配布物ビルド (NoZip でインストーラー専用)
    if (-not $SkipBuild) {
        $buildArgs = @("-NoZip")
        if ($SkipWeb)   { $buildArgs += "-SkipWeb" }
        if ($SkipEmbed) { $buildArgs += "-SkipEmbed" }
        Write-Host "[TNDem] running build-all.ps1 $buildArgs"
        & (Join-Path $root "scripts\build-all.ps1") @buildArgs
    } else {
        Write-Host "[TNDem] build: skipped (SkipBuild)"
    }

    if (-not (Test-Path $dist)) {
        throw "dist\TNDem\ が存在しません。-SkipBuild を外して再実行してください。"
    }

    # 2) バージョン文字列を VERSION.txt から取得
    #    PowerShell 5.1 の Set-Content -Encoding utf8 は BOM 付きで書くため、先頭の BOM を剥がす。
    $versionFile = Join-Path $dist "VERSION.txt"
    if (-not (Test-Path $versionFile)) {
        throw "VERSION.txt が見つかりません: $versionFile"
    }
    $rawVersion = Get-Content $versionFile -Raw
    $version = $rawVersion.TrimStart([char]0xFEFF).Trim()
    if (-not $version) { throw "VERSION.txt が空です" }
    Write-Host "[TNDem] version: $version"

    # 3) ISCC.exe を探す
    $iscc = @(
        "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
        "${env:ProgramFiles}\Inno Setup 6\ISCC.exe"
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $iscc) {
        throw @"
Inno Setup 6 が見つかりません。
https://jrsoftware.org/isdl.php から innosetup-6.x.x.exe を取得し、開発PCにインストールしてください。
インストール先既定: C:\Program Files (x86)\Inno Setup 6\
"@
    }
    Write-Host "[TNDem] ISCC: $iscc"

    # 4) Inno Setup コンパイル
    $iss = Join-Path $root "scripts\TNDem.iss"
    if (-not (Test-Path $iss)) {
        throw "Inno Setup スクリプトが見つかりません: $iss"
    }
    Write-Host "[TNDem] compiling installer..."
    & $iscc "/DMyAppVersion=$version" $iss
    $isccExit = $LASTEXITCODE
    if ($isccExit -ne 0) {
        throw "ISCC.exe failed (exit $isccExit)"
    }

    # 5) 結果表示
    $out = Join-Path $root "dist\TNDem-Setup-$version.exe"
    if (-not (Test-Path $out)) {
        throw "Setup EXE が出力されていません: $out"
    }
    $sizeMb = [Math]::Round((Get-Item $out).Length / 1MB, 1)
    Write-Host ""
    Write-Host "========================================================"
    Write-Host "[TNDem] インストーラービルド完了"
    Write-Host "  EXE      : $out ($sizeMb MB)"
    Write-Host "  バージョン: $version"
    Write-Host "  ログ     : $logFile"
    Write-Host "========================================================"
}
catch {
    Write-Host ""
    Write-Host "========================================================" -ForegroundColor Red
    Write-Host "[TNDem] ビルド失敗" -ForegroundColor Red
    Write-Host "  メッセージ: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "  発生箇所  : $($_.InvocationInfo.PositionMessage)" -ForegroundColor Red
    Write-Host "  ログ      : $logFile" -ForegroundColor Red
    Write-Host "========================================================" -ForegroundColor Red
    try { Stop-Transcript | Out-Null } catch {}
    Pause-IfInteractive
    exit 1
}
finally {
    try { Stop-Transcript | Out-Null } catch {}
}

Pause-IfInteractive
