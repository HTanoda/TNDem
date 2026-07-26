; TNDem.iss — Inno Setup 6 スクリプト
;
; ビルド方法:
;   "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" /DMyAppVersion=20260422-1530 scripts\TNDem.iss
;
; 通常は scripts\build-installer.ps1 から呼び出すこと。

#ifndef MyAppVersion
  #define MyAppVersion "0.0.0-dev"
#endif

[Setup]
; AppId は固定 GUID。これを変えると上書きインストールが効かなくなる。
AppId={{A7F4C3E2-9B5D-4C1A-8E2F-1234567890AB}
AppName=TNDem
AppVersion={#MyAppVersion}
AppVerName=TNDem {#MyAppVersion}
AppPublisher=TND
DefaultDirName={localappdata}\TNDem
DefaultGroupName=TNDem
DisableDirPage=no
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir={#SourcePath}\..\dist
OutputBaseFilename=TNDem-Setup-{#MyAppVersion}
SetupIconFile={#SourcePath}\..\TNDem.ico
UninstallDisplayIcon={app}\TNDem.ico
UninstallDisplayName=TNDem
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
CloseApplications=force
RestartApplications=no
ArchitecturesInstallIn64BitMode=x64compatible
ArchitecturesAllowed=x64compatible

[Languages]
Name: "japanese"; MessagesFile: "compiler:Languages\Japanese.isl"

[Tasks]
Name: "desktopicon"; Description: "デスクトップにショートカットを作成する"; GroupDescription: "追加タスク:"

[Files]
; ルート直下のファイル
Source: "{#SourcePath}\..\dist\TNDem\TNDem.bat";       DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourcePath}\..\dist\TNDem\TNDem.ico";       DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourcePath}\..\dist\TNDem\VERSION.txt";     DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourcePath}\..\dist\TNDem\OPS_README.txt";  DestDir: "{app}"; Flags: ignoreversion
; app\ 配下を再帰コピー（python-embed / server / web / setup.ps1 を含む）
Source: "{#SourcePath}\..\dist\TNDem\app\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs

[Dirs]
; data フォルダはディレクトリ構造のみ作成（既存があれば残る）
Name: "{app}\data\cases"
Name: "{app}\data\activity"
Name: "{app}\data\locks"
Name: "{app}\data\session"

[Icons]
Name: "{group}\TNDem";            Filename: "{app}\TNDem.bat"; IconFilename: "{app}\TNDem.ico"; WorkingDir: "{app}"
Name: "{group}\TNDem を削除";     Filename: "{uninstallexe}"
Name: "{userdesktop}\TNDem";      Filename: "{app}\TNDem.bat"; IconFilename: "{app}\TNDem.ico"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
; 完了画面の「TNDem を起動する」チェックボックス。初回起動時に setup.ps1 が走る。
Filename: "{app}\TNDem.bat"; Description: "TNDem を起動する"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent shellexec

[UninstallRun]
; アンインストール前に Embeddable Python のプロセスを強制終了（ファイルロック解放）
; ErrorCodes 128 はプロセス未存在 (taskkill が「該当なし」で返す) を許容
Filename: "{cmd}"; Parameters: "/C taskkill /F /IM python.exe /FI ""IMAGEPATH eq {app}\app\python-embed\*"" 2>nul & taskkill /F /IM pythonw.exe /FI ""IMAGEPATH eq {app}\app\python-embed\*"" 2>nul & exit 0"; Flags: runhidden; RunOnceId: "KillTNDemPython"

[Code]
// 旧バージョンのアンインストール用レジストリエントリを HKCU/HKLM 両方から消す。
//
// 背景: PrivilegesRequired=lowest + Dialog で、前回と今回のインストールスコープが
//   違うと（例: 前回は現在ユーザー → 今回は全ユーザー）別ハイブに古いエントリが残り、
//   「インストールされているアプリ」に旧 DisplayVersion / Publisher が表示され続ける。
//   ssInstall ステップで両ハイブを掃除し、その後 Inno Setup が新値で再生成する。
const
  UninstallKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{{A7F4C3E2-9B5D-4C1A-8E2F-1234567890AB}_is1';

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssInstall then begin
    RegDeleteKeyIncludingSubkeys(HKEY_CURRENT_USER, UninstallKey);
    RegDeleteKeyIncludingSubkeys(HKEY_LOCAL_MACHINE, UninstallKey);
  end;
end;

[UninstallDelete]
; Embeddable Python が実行時に生成する __pycache__/*.pyc やログ等を含めて
; app\ と logs\ をツリーごと削除する。
; （TNDem.config.bat と data\ はここで指定しないので保護される）
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\logs"
