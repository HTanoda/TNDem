# build-all.ps1
# 配布一式 dist\TNDem\ を生成し、ZIP 化する。
#
# 使い方:
#   .\scripts\build-all.ps1             # 通常ビルド (フォルダ + ZIP)
#   .\scripts\build-all.ps1 -SkipWeb    # フロント再ビルドをスキップ（既存 web\dist を流用）
#   .\scripts\build-all.ps1 -SkipEmbed  # Embeddable Python を再取得しない
#   .\scripts\build-all.ps1 -NoZip      # ZIP 化をスキップ（インストーラー専用ビルド時）

param(
    [switch]$SkipWeb,
    [switch]$SkipEmbed,
    [switch]$NoZip
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root "dist\TNDem"
$distApp = Join-Path $dist "app"

# 0) 既存配布物をクリーン（.cache と python-embed は build-embed.ps1 側で管理）
if (Test-Path (Join-Path $distApp "server")) {
    Remove-Item -Recurse -Force (Join-Path $distApp "server")
}
if (Test-Path (Join-Path $distApp "web")) {
    Remove-Item -Recurse -Force (Join-Path $distApp "web")
}

# 1) フロントエンドをビルド
if (-not $SkipWeb) {
    Push-Location (Join-Path $root "web")
    try {
        Write-Host "[TNDem] web: npm install"
        npm install --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
        Write-Host "[TNDem] web: npm run build"
        npm run build
        if ($LASTEXITCODE -ne 0) { throw "npm build failed" }
    } finally {
        Pop-Location
    }
} else {
    Write-Host "[TNDem] web: skipped (SkipWeb)"
    if (-not (Test-Path (Join-Path $root "web\dist\index.html"))) {
        throw "web\dist が存在しません。-SkipWeb を外して再実行してください。"
    }
}

# 2) Embeddable Python を用意
if (-not $SkipEmbed) {
    & (Join-Path $root "scripts\build-embed.ps1")
} else {
    Write-Host "[TNDem] embed: skipped (SkipEmbed)"
    if (-not (Test-Path (Join-Path $distApp "python-embed\python.exe"))) {
        throw "python-embed が存在しません。-SkipEmbed を外して再実行してください。"
    }
}

# 3) バックエンドと web ビルド成果物をコピー（__pycache__ は除外）
New-Item -ItemType Directory -Force -Path (Join-Path $distApp "server") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $distApp "web") | Out-Null

Write-Host "[TNDem] copy: server\app"
$excludedDirs = @("__pycache__", ".pytest_cache", ".mypy_cache")
Get-ChildItem -Recurse (Join-Path $root "server\app") `
  | Where-Object { $_.PSIsContainer -eq $false -and $_.FullName -notmatch '\\(__pycache__|\.pytest_cache|\.mypy_cache)\\' } `
  | ForEach-Object {
        $rel = $_.FullName.Substring((Join-Path $root "server\").Length)
        $target = Join-Path $distApp "server\$rel"
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
        Copy-Item -Force $_.FullName $target
    }
Copy-Item -Force (Join-Path $root "server\launcher.py") (Join-Path $distApp "server\")
Copy-Item -Force (Join-Path $root "server\requirements.txt") (Join-Path $distApp "server\")

Write-Host "[TNDem] copy: web\dist\* → app\web\"
Copy-Item -Recurse -Force (Join-Path $root "web\dist\*") (Join-Path $distApp "web\")

# 4) 起動スクリプト + アイコン + 設定テンプレ + 運用 README
Copy-Item -Force (Join-Path $root "TNDem.bat") (Join-Path $dist "TNDem.bat")
if (Test-Path (Join-Path $root "TNDem.ico")) {
    Copy-Item -Force (Join-Path $root "TNDem.ico") (Join-Path $dist "TNDem.ico")
}
Copy-Item -Force (Join-Path $root "scripts\setup.ps1") (Join-Path $distApp "setup.ps1")
Copy-Item -Force (Join-Path $root "scripts\OPS_README.txt") (Join-Path $dist "OPS_README.txt")

# 5) data ディレクトリは空で用意（運用時は共有ドライブを指す）
New-Item -ItemType Directory -Force -Path (Join-Path $dist "data\cases") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $dist "data\activity") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $dist "data\locks") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $dist "data\session") | Out-Null

# 6) バージョン情報（リリース時にここを更新する）
$version = "1.2.1"
"$version" | Set-Content -Encoding utf8 (Join-Path $dist "VERSION.txt")

# 7) ZIP（インストーラー専用ビルドでは -NoZip でスキップ）
if ($NoZip) {
    Write-Host ""
    Write-Host "========================================================"
    Write-Host "[TNDem] ビルド完了 (NoZip)"
    Write-Host "  フォルダ : $dist"
    Write-Host "  バージョン: $version"
    Write-Host "========================================================"
} else {
    $zip = Join-Path $root "dist\TNDem-$version.zip"
    if (Test-Path $zip) { Remove-Item -Force $zip }
    Write-Host "[TNDem] packaging ZIP: $zip"
    Compress-Archive -Path $dist -DestinationPath $zip -CompressionLevel Optimal

    $sizeMb = [Math]::Round((Get-Item $zip).Length / 1MB, 1)
    Write-Host ""
    Write-Host "========================================================"
    Write-Host "[TNDem] ビルド完了"
    Write-Host "  フォルダ : $dist"
    Write-Host "  ZIP      : $zip ($sizeMb MB)"
    Write-Host "  バージョン: $version"
    Write-Host "========================================================"
}
