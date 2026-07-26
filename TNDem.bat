@echo off
REM TNDem launcher - Embeddable Python + FastAPI を起動
setlocal ENABLEDELAYEDEXPANSION
set "ROOT=%~dp0"
set "APP=%ROOT%app"

REM --- PowerShell や start /D へ渡す用に、末尾の \ を外した ROOT を用意 ---
REM   %~dp0 は末尾に \ 付きで展開されるため、そのまま "..." で括ると
REM   末尾が \" となり、引数パーサが壊れる箇所がある。
set "ROOT_NOSLASH=%ROOT%"
if "%ROOT_NOSLASH:~-1%"=="\" set "ROOT_NOSLASH=%ROOT_NOSLASH:~0,-1%"

REM --- 初回セットアップ：TNDem.config.bat が無ければダイアログを出す ---
if not exist "%ROOT%TNDem.config.bat" (
    if exist "%APP%\setup.ps1" (
        powershell -NoProfile -ExecutionPolicy Bypass -File "%APP%\setup.ps1" -Root "%ROOT_NOSLASH%"
        if not exist "%ROOT%TNDem.config.bat" (
            echo セットアップが完了していません。TNDem.bat を再度ダブルクリックしてやり直してください。
            pause
            exit /b 1
        )
    )
)

REM --- 各 PC ごとの設定を読む ---
if exist "%ROOT%TNDem.config.bat" call "%ROOT%TNDem.config.bat"

REM --- 未設定なら配布ルートの data\ を使う（既定） ---
if "%TNDEM_DATA_DIR%"=="" set "TNDEM_DATA_DIR=%ROOT%data"

set "PYW=%APP%\python-embed\pythonw.exe"
set "PY=%APP%\python-embed\python.exe"
if exist "%PYW%" (
    start "TNDem" /D "%ROOT_NOSLASH%" "%PYW%" "%APP%\server\launcher.py"
) else if exist "%PY%" (
    start "TNDem" /D "%ROOT_NOSLASH%" "%PY%" "%APP%\server\launcher.py"
) else (
    echo [TNDem] Embeddable Python が見つかりません: %APP%\python-embed\
    echo 管理者に連絡してください。
    pause
)
endlocal