; Kage Server installer (Inno Setup 6). Built by scripts\pack-server.ps1, which stages the files
; and passes AppVersion, SourceDir, OutputDir and IconFile.
;
; Per-user install (no admin) in %LOCALAPPDATA%\Programs\Kage Server:
;   node\node.exe, server\, web\, kage-tv\, tray\KageServer.exe (the tray app that runs the server)
; Library data stays in %APPDATA%\Kage Server (the server moves it there from
; %APPDATA%\media-ninja, its name before the rename to Kage), so reinstalling or uninstalling never touches it.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

#define AppName "Kage Server"
#define TrayExe "KageServer.exe"

[Setup]
AppId={{023BFDE7-8752-408B-8452-D7F689B10EAE}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Kage
DefaultDirName={localappdata}\Programs\Kage Server
DisableDirPage=auto
DisableProgramGroupPage=yes
DisableReadyPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=Kage-Server-Setup
SetupIconFile={#IconFile}
UninstallDisplayIcon={app}\tray\{#TrayExe}
UninstallDisplayName={#AppName}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=no

[Messages]
FinishedLabel=Kage Server is installed. It runs from the system tray: click its icon to open Kage, or right-click it for the address your other devices connect to.%n%nThe first time it starts, Windows asks whether to let it through the firewall: allow Private networks so your other devices can reach it.%n%nKage also needs a full ffmpeg on PATH for scanning and playback. The tray icon tells you if it's missing.

[Tasks]
Name: autostart; Description: "Start Kage Server when I sign in to Windows"

[InstallDelete]
; An update replaces the program files outright, so nothing from the old version lingers.
Type: filesandordirs; Name: "{app}\server"
Type: filesandordirs; Name: "{app}\web"
Type: filesandordirs; Name: "{app}\kage-tv"
Type: filesandordirs; Name: "{app}\release-notes"
Type: filesandordirs; Name: "{app}\node"
Type: filesandordirs; Name: "{app}\tray"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{userprograms}\{#AppName}"; Filename: "{app}\tray\{#TrayExe}"; WorkingDir: "{app}"

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "{#AppName}"; \
  ValueData: """{app}\tray\{#TrayExe}"""; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\tray\{#TrayExe}"; WorkingDir: "{app}"; Description: "Start Kage Server now"; Flags: nowait postinstall

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Code]
// The tray app quits (stopping node) when stop.flag appears in the install folder; whatever is
// still running after a few seconds is ended, so files can be replaced or removed.
procedure StopServer();
var
  ResultCode: Integer;
  Flag: String;
begin
  if not FileExists(ExpandConstant('{app}\tray\{#TrayExe}')) then Exit;
  Flag := ExpandConstant('{app}\stop.flag');
  SaveStringToFile(Flag, 'stop', False);
  Sleep(4000);
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T /IM {#TrayExe}', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  DeleteFile(Flag);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopServer();
  Result := '';
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then StopServer();
end;
