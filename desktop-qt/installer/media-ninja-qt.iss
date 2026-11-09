; Media Ninja desktop (Qt + libmpv) installer. Built by desktop-qt\scripts\pack.ps1, which passes
; AppVersion, SourceDir (the staged app folder), OutputDir and IconFile.
; Per-user install (no admin prompt); user data in %APPDATA%\media-ninja\qt is left alone.

#define AppName "Media Ninja"
#define AppExe "media-ninja-qt.exe"
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
; Same AppId across versions, so a new version installs over the old one.
AppId={{3F6B2C9E-8A41-4D7B-B5E2-1C9A7F0D6E38}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=KAGE
DefaultDirName={localappdata}\Programs\Media Ninja
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir={#OutputDir}
OutputBaseFilename=MediaNinja-Setup-{#AppVersion}
SetupIconFile={#IconFile}
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
; Closes a running copy (Restart Manager) before replacing its files.
CloseApplications=yes

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[InstallDelete]
; Clear the previous version's files, so no stale Qt DLLs or plugins linger.
Type: filesandordirs; Name: "{app}\*"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
; Same taskbar identity the app sets for itself (com.kage.qt), so pinned icons group with it.
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"; AppUserModelID: "com.kage.qt"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; AppUserModelID: "com.kage.qt"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent
