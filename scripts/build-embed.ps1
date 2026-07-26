# build-embed.ps1
# Embeddable Python をダウンロードし、TNDem の依存を同梱する。
# 生成物: dist\TNDem\app\python-embed\
#
# 使い方:
#   .\scripts\build-embed.ps1                # 既定: Python 3.12.7 amd64
#   .\scripts\build-embed.ps1 -Version 3.12.7 -Arch amd64

param(
    [string]$Version = "3.12.7",
    [ValidateSet("amd64", "win32")]
    [string]$Arch = "amd64"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$distApp = Join-Path $root "dist\TNDem\app"
$embedDir = Join-Path $distApp "python-embed"
$zipUrl = "https://www.python.org/ftp/python/$Version/python-$Version-embed-$Arch.zip"
$getPipUrl = "https://bootstrap.pypa.io/get-pip.py"
$cache = Join-Path $root ".cache"

New-Item -ItemType Directory -Force -Path $cache, $distApp | Out-Null

$zipPath = Join-Path $cache "python-$Version-embed-$Arch.zip"
if (-not (Test-Path $zipPath)) {
    Write-Host "[TNDem] Downloading $zipUrl"
    Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath
}

if (Test-Path $embedDir) {
    $items = @(Get-ChildItem -Path $embedDir -Force -ErrorAction SilentlyContinue)
    if ($items.Count -gt 0) {
        # 残留していれば削除（AV/エクスプローラ等で一時ロックされがちなのでリトライ）
        $attempts = 0
        while ($attempts -lt 5) {
            try {
                Remove-Item -Recurse -Force $embedDir -ErrorAction Stop
                break
            } catch {
                Start-Sleep -Seconds 2
                $attempts++
            }
        }
        if (Test-Path $embedDir) {
            # 最終手段: 中身だけ削除してフォルダは再利用
            Get-ChildItem $embedDir -Force | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}
New-Item -ItemType Directory -Force -Path $embedDir | Out-Null

Write-Host "[TNDem] Extracting to $embedDir"
Expand-Archive -Path $zipPath -DestinationPath $embedDir -Force

# python3xx._pth を書き換えて site-packages を有効化
# ※ BOM を付けると sys.path の先頭に \ufeff が混入し Python が encodings を見失う。
#    必ず ASCII (BOM なし) で書く。
$pthFiles = Get-ChildItem -Path $embedDir -Filter "python*._pth"
foreach ($pth in $pthFiles) {
    $lines = Get-Content $pth.FullName
    $lines = $lines | ForEach-Object { $_ -replace "^#\s*import site\s*$", "import site" }
    if (-not ($lines -match "^import site\s*$")) {
        $lines += "import site"
    }
    # ASCII エンコーディングで書き込み (BOM なし保証)
    [System.IO.File]::WriteAllLines($pth.FullName, $lines, (New-Object System.Text.ASCIIEncoding))
}

# pip をインストール
$getPip = Join-Path $cache "get-pip.py"
if (-not (Test-Path $getPip)) {
    Write-Host "[TNDem] Downloading get-pip.py"
    Invoke-WebRequest -Uri $getPipUrl -OutFile $getPip
}
$pyExe = Join-Path $embedDir "python.exe"
Write-Host "[TNDem] Installing pip"
& $pyExe $getPip --no-warn-script-location

# 依存パッケージをインストール
$req = Join-Path $root "server\requirements.txt"
Write-Host "[TNDem] Installing requirements"
& $pyExe -m pip install --no-warn-script-location -r $req

Write-Host "[TNDem] Embeddable Python ready: $embedDir"
