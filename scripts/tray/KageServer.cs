// Production backend supervisor with a tray icon (replaces scripts/start-backend.ps1 for the
// "Kage Server" login task). It's a GUI-subsystem exe, so no console window is ever shown:
// node runs hidden, its output goes to %APPDATA%\Kage Server\logs\server.log, and it is restarted
// after a crash (gives up after 5 crashes in 10 minutes, like the old script).
//
// Built by scripts/backend-prod.ps1 (deploy) and scripts/pack-server.ps1 with the .NET Framework
// compiler (C# 5):
//   csc /target:winexe /win32icon:<ico> /r:System.Windows.Forms.dll /r:System.Drawing.dll KageServer.cs
//
// Layout: <release>\tray\KageServer.exe runs <release>\server\dist\main.js.
// Args: --node <path to node.exe>  (else <release>\node\node.exe, else PATH, else Program Files\nodejs)
// <release>\..\stop.flag appearing (backend-prod.ps1 stop/deploy) stops node and quits. The Kage
// Server installer (scripts/server-installer) bundles node.exe and uses <release>\stop.flag.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

static class Program {
  [STAThread]
  static void Main(string[] args) {
    bool created;
    using (var mutex = new Mutex(true, @"Local\KageServerTray", out created)) {
      if (!created) return;
      SetProcessDPIAware();
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      var app = new TrayApp(args);
      if (app.ShouldRun) Application.Run(app);
    }
  }

  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
}

enum State { Starting, Running, NotAnswering, Restarting, Stopped, Crashed, PortBusy }

class TrayApp : ApplicationContext {
  readonly string releaseDir, serverDir, mainJs, nodeExe, logPath, stopFlag, versionText;
  readonly int port;
  readonly DateTime startedAt = DateTime.Now;
  readonly NotifyIcon tray;
  readonly System.Windows.Forms.Timer timer;
  readonly ToolStripMenuItem headerItem, toggleItem;
  readonly Dictionary<State, Icon> icons = new Dictionary<State, Icon>();
  readonly object logLock = new object();
  readonly List<DateTime> crashes = new List<DateTime>();

  StreamWriter logWriter;
  Process proc;
  Job job;
  State state = State.Stopped;
  DateTime restartAt;
  int ticks;
  bool checking, everHealthy, ffmpegMissing, ffmpegGetting, ffmpegWarned;
  ToolStripMenuItem ffmpegItem;
  ContextMenuStrip menu;
  readonly List<ToolStripItem> addressItems = new List<ToolStripItem>();

  public bool ShouldRun { get; private set; }

  public TrayApp(string[] args) {
    releaseDir = Path.GetDirectoryName(Path.GetDirectoryName(Application.ExecutablePath));
    serverDir = Path.Combine(releaseDir, "server");
    mainJs = Path.Combine(serverDir, @"dist\main.js");
    // Same data folder as the server (server/src/config/data-dir.ts).
    string dataDir = Env("DATA");
    if (string.IsNullOrEmpty(dataDir)) dataDir = DefaultDataDir();
    string logDir = Path.Combine(dataDir, "logs");
    Directory.CreateDirectory(logDir);
    logPath = Path.Combine(logDir, "server.log");
    // backend-prod.ps1: %LOCALAPPDATA%\Kage Server\stop.flag next to the release folders (current,
    // previous). The installer's layout (it bundles node.exe): in the install folder.
    bool installed = File.Exists(Path.Combine(releaseDir, @"node\node.exe"));
    stopFlag = installed ? Path.Combine(releaseDir, "stop.flag") : Path.Combine(Path.GetDirectoryName(releaseDir), "stop.flag");
    port = ReadPort(Path.Combine(dataDir, "config.json"));
    nodeExe = FindNode(args, releaseDir);
    string versionFile = Path.Combine(releaseDir, "VERSION.txt");
    versionText = File.Exists(versionFile) ? File.ReadAllText(versionFile).Trim() : "";

    // A flag left from an earlier stop doesn't keep it from starting at login; only a new one counts.
    try { File.Delete(stopFlag); } catch { }

    if (PortOpen()) { Log("port " + port + " already in use; leaving the existing server alone"); return; }
    if (!File.Exists(mainJs)) { Log("missing " + mainJs); return; }
    if (nodeExe == null) { Log("could not find node.exe"); return; }
    ShouldRun = true;

    Image baseIcon = LoadIconImage(SystemInformation.SmallIconSize.Width);
    icons[State.Running] = WithDot(baseIcon, Color.FromArgb(46, 160, 67));
    icons[State.Starting] = icons[State.Restarting] = icons[State.NotAnswering] = WithDot(baseIcon, Color.FromArgb(230, 160, 20));
    icons[State.Stopped] = icons[State.PortBusy] = WithDot(baseIcon, Color.FromArgb(140, 140, 140));
    icons[State.Crashed] = WithDot(baseIcon, Color.FromArgb(215, 50, 40));

    menu = new ContextMenuStrip();
    headerItem = new ToolStripMenuItem { Enabled = false };
    menu.Items.Add(headerItem);
    if (versionText.Length > 0) menu.Items.Add(new ToolStripMenuItem(versionText) { Enabled = false });
    menu.Items.Add(new ToolStripSeparator());
    var open = new ToolStripMenuItem("Open Kage", null, delegate { OpenUrl(); });
    open.Font = new Font(open.Font, FontStyle.Bold);
    menu.Items.Add(open);
    ffmpegItem = new ToolStripMenuItem("ffmpeg missing: see Settings", null, delegate { Shell("http://localhost:" + port + "/settings#server"); }) { Visible = false };
    menu.Items.Add(ffmpegItem);
    menu.Items.Add(new ToolStripSeparator());
    // "Connect from other devices": this PC's addresses right now, filled in when the menu opens.
    menu.Opening += delegate { AddressesFill(); };
    menu.Items.Add("Restart server", null, delegate { StopNode(); StartNode(); });
    toggleItem = new ToolStripMenuItem("Stop server", null, delegate {
      if (proc != null || state == State.Restarting) { StopNode(); SetState(State.Stopped); }
      else { crashes.Clear(); StartNode(); }
    });
    menu.Items.Add(toggleItem);
    menu.Items.Add(new ToolStripSeparator());
    menu.Items.Add("Quit (stops the server)", null, delegate { Quit(); });

    tray = new NotifyIcon { ContextMenuStrip = menu, Visible = true };
    tray.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) OpenUrl(); };

    timer = new System.Windows.Forms.Timer { Interval = 1000 };
    timer.Tick += delegate { Tick(); };
    timer.Start();

    Application.ApplicationExit += delegate { KillNode(); };
    StartNode();
  }

  // ---- node process --------------------------------------------------------------------------

  void StartNode() {
    if (proc != null) return;
    if (PortOpen()) {
      SetState(State.PortBusy);
      tray.ShowBalloonTip(5000, "Kage Server", "Port " + port + " is in use by another server (the dev server?). Stop it first.", ToolTipIcon.Warning);
      return;
    }
    RotateLog();
    Log("starting " + nodeExe + " " + mainJs);
    var psi = new ProcessStartInfo(nodeExe, "\"" + mainJs + "\"") {
      WorkingDirectory = serverDir,
      UseShellExecute = false,
      CreateNoWindow = true,
      RedirectStandardOutput = true,
      RedirectStandardError = true,
      StandardOutputEncoding = Encoding.UTF8,
      StandardErrorEncoding = Encoding.UTF8,
    };
    psi.EnvironmentVariables["NODE_ENV"] = "production";
    try {
      lock (logLock) {
        logWriter = new StreamWriter(new FileStream(logPath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete), new UTF8Encoding(false));
        logWriter.AutoFlush = true;
      }
      var p = new Process { StartInfo = psi };
      p.OutputDataReceived += (s, e) => WriteRaw(e.Data);
      p.ErrorDataReceived += (s, e) => WriteRaw(e.Data);
      p.Start();
      // Node dies with this app, even if it's killed (deploy/stop fall back to that).
      job = new Job();
      job.Add(p);
      p.BeginOutputReadLine();
      p.BeginErrorReadLine();
      proc = p;
      everHealthy = false;
      SetState(State.Starting);
    } catch (Exception ex) {
      CloseLogWriter();
      Log("could not start node: " + ex.Message);
      SetState(State.Crashed);
    }
  }

  // Kills node and waits for it; no state change, no restart.
  void StopNode() {
    var p = proc;
    if (p == null) return;
    proc = null;
    Log("stopping the server");
    KillNode(p);
    try { p.WaitForExit(5000); } catch { }
    CloseLogWriter();
    Log("server stopped");
  }

  void KillNode() { KillNode(proc); }

  void KillNode(Process p) {
    try { if (job != null) { job.Dispose(); job = null; } } catch { }
    try { if (p != null && !p.HasExited) p.Kill(); } catch { }
  }

  void OnExited() {
    var p = proc;
    proc = null;
    try { p.WaitForExit(); } catch { }  // flushes the remaining output
    int code = -1;
    try { code = p.ExitCode; } catch { }
    if (job != null) { job.Dispose(); job = null; }
    CloseLogWriter();
    Log("server exited with code " + code);
    if (code == 0) { SetState(State.Stopped); return; }

    DateTime now = DateTime.Now;
    crashes.RemoveAll(t => (now - t).TotalMinutes >= 10);
    crashes.Add(now);
    if (crashes.Count >= 5) {
      Log("crashed 5 times in 10 minutes; not restarting again");
      SetState(State.Crashed);
      tray.ShowBalloonTip(10000, "Kage Server stopped", "It crashed 5 times in 10 minutes. See the log; use Start server from this icon to try again.", ToolTipIcon.Error);
      return;
    }
    restartAt = now.AddSeconds(5);
    SetState(State.Restarting);
  }

  // ---- timer: exit detection, restart, stop flag, health --------------------------------------

  void Tick() {
    ticks++;
    if (File.Exists(stopFlag) && File.GetLastWriteTime(stopFlag) >= startedAt) {
      Log("stop flag found; quitting");
      Quit();
      return;
    }
    if (proc != null && proc.HasExited) OnExited();
    if (state == State.Restarting && DateTime.Now >= restartAt) {
      if (PortOpen()) { Log("port " + port + " taken while restarting; leaving it"); SetState(State.PortBusy); }
      else StartNode();
    }
    if (proc != null && !checking && (state == State.Starting || ticks % 5 == 0)) CheckHealth();
  }

  async void CheckHealth() {
    checking = true;
    var p = proc;
    bool ok = await Task.Run(() => Healthy());
    checking = false;
    if (p != proc || proc == null) return;
    if (ok) { everHealthy = true; SetState(State.Running); FfmpegShow(); }
    else if (everHealthy) SetState(State.NotAnswering);
  }

  bool Healthy() {
    try {
      var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
      req.Timeout = 3000;
      req.Proxy = null;
      using (var res = (HttpWebResponse)req.GetResponse()) {
        if (res.StatusCode != HttpStatusCode.OK) return false;
        using (var reader = new StreamReader(res.GetResponseStream())) {
          string body = reader.ReadToEnd();
          ffmpegMissing = Regex.IsMatch(body, "\"ffmpeg\"\\s*:\\s*false");
          ffmpegGetting = Regex.IsMatch(body, "\"ffmpegInstall\"\\s*:\\s*\"downloading\"");
        }
        return true;
      }
    } catch { return false; }
  }

  // The server downloads its own ffmpeg the first time (a minute or so): the menu says so meanwhile.
  // If that fails, say so once, and keep a menu entry to Settings, which says why and can retry.
  void FfmpegShow() {
    ffmpegItem.Visible = ffmpegMissing;
    ffmpegItem.Text = ffmpegGetting ? "Getting ffmpeg..." : "ffmpeg missing: see Settings";
    ffmpegItem.Enabled = !ffmpegGetting;
    if (!ffmpegMissing || ffmpegGetting || ffmpegWarned) return;
    ffmpegWarned = true;
    tray.ShowBalloonTip(10000, "Kage Server needs ffmpeg",
      "Kage couldn't download ffmpeg, which scanning and playback need. Choose \"ffmpeg missing\" in this icon's menu to see why and try again.", ToolTipIcon.Warning);
  }

  // ---- addresses for other devices -----------------------------------------------------------

  void AddressesFill() {
    foreach (var item in addressItems) { menu.Items.Remove(item); item.Dispose(); }
    addressItems.Clear();
    int at = menu.Items.IndexOf(ffmpegItem) + 2;  // after the separator below Open / ffmpeg
    addressItems.Add(new ToolStripMenuItem("Connect from other devices (click to copy):") { Enabled = false });
    List<string> found = LanAddresses();
    if (found.Count == 0) addressItems.Add(new ToolStripMenuItem("    No network connection") { Enabled = false });
    foreach (string entry in found) {
      string[] parts = entry.Split('|');
      string url = "http://" + parts[0] + ":" + port;
      string label = "    " + url + (parts[1].Length > 0 ? "   (" + parts[1] + ")" : "");
      addressItems.Add(new ToolStripMenuItem(label, null, delegate {
        try { Clipboard.SetText(url); } catch { }
        tray.ShowBalloonTip(3000, "Kage Server", "Copied " + url, ToolTipIcon.Info);
      }));
    }
    addressItems.Add(new ToolStripSeparator());
    for (int i = 0; i < addressItems.Count; i++) menu.Items.Insert(at + i, addressItems[i]);
  }

  // "ip|label" for each IPv4 address other devices can use. Virtual adapters (Hyper-V, WSL,
  // Docker, VMs) are left out; Tailscale is kept and named.
  static List<string> LanAddresses() {
    var result = new List<string>();
    try {
      foreach (NetworkInterface nic in NetworkInterface.GetAllNetworkInterfaces()) {
        if (nic.OperationalStatus != OperationalStatus.Up) continue;
        if (nic.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
        string what = (nic.Name + " " + nic.Description).ToLowerInvariant();
        bool tailscale = what.Contains("tailscale");
        if (!tailscale && Regex.IsMatch(what, "vethernet|hyper-v|virtual|vmware|virtualbox|wsl|docker|bluetooth|loopback")) continue;
        foreach (UnicastIPAddressInformation a in nic.GetIPProperties().UnicastAddresses) {
          if (a.Address.AddressFamily != AddressFamily.InterNetwork) continue;
          string ip = a.Address.ToString();
          if (ip.StartsWith("169.254.")) continue;  // no address from the router: not reachable
          result.Add(ip + "|" + (tailscale ? "Tailscale" : ""));
        }
      }
    } catch { }
    return result;
  }

  bool PortOpen() {
    try {
      using (var c = new TcpClient()) {
        var r = c.BeginConnect("127.0.0.1", port, null, null);
        if (!r.AsyncWaitHandle.WaitOne(500)) return false;
        c.EndConnect(r);
        return true;
      }
    } catch { return false; }
  }

  void SetState(State s) {
    state = s;
    string text;
    switch (s) {
      case State.Running: text = "Running on port " + port; break;
      case State.Starting: text = "Starting..."; break;
      case State.NotAnswering: text = "Running, not answering"; break;
      case State.Restarting: text = "Crashed, restarting..."; break;
      case State.Crashed: text = "Stopped after crashing"; break;
      case State.PortBusy: text = "Stopped: port " + port + " is in use"; break;
      default: text = "Stopped"; break;
    }
    headerItem.Text = "Server: " + text;
    toggleItem.Text = proc != null || s == State.Restarting ? "Stop server" : "Start server";
    tray.Icon = icons[s];
    string tip = "Kage Server: " + text;
    tray.Text = tip.Length > 63 ? tip.Substring(0, 63) : tip;
  }

  void Quit() {
    timer.Stop();
    StopNode();
    tray.Visible = false;
    tray.Dispose();
    ExitThread();
  }

  // ---- helpers -------------------------------------------------------------------------------

  void OpenUrl() { Shell("http://localhost:" + port + "/"); }

  static void Shell(string target) {
    try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); } catch { }
  }

  void WriteRaw(string line) {
    if (line == null) return;
    lock (logLock) { if (logWriter != null) try { logWriter.WriteLine(line); } catch { } }
  }

  void CloseLogWriter() {
    lock (logLock) { if (logWriter != null) { try { logWriter.Dispose(); } catch { } logWriter = null; } }
  }

  void Log(string message) {
    string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss zzz") + " [tray] " + message;
    lock (logLock) {
      try {
        if (logWriter != null) logWriter.WriteLine(line);
        else File.AppendAllText(logPath, line + Environment.NewLine, new UTF8Encoding(false));
      } catch { }
    }
  }

  void RotateLog() {
    try {
      var fi = new FileInfo(logPath);
      if (fi.Exists && fi.Length > 5 * 1024 * 1024) {
        string old = logPath + ".old";
        if (File.Exists(old)) File.Delete(old);
        File.Move(logPath, old);
      }
    } catch { }
  }

  // KAGE_<name>, else its name from before the rename to Kage (server/src/config/env.ts).
  static string Env(string name) {
    foreach (string prefix in new[] { "KAGE_", "MEDIA_NINJA_", "MN_" }) {
      string value = Environment.GetEnvironmentVariable(prefix + name);
      if (!string.IsNullOrEmpty(value)) return value;
    }
    return null;
  }

  // %APPDATA%\Kage Server. The first start after the rename moves %APPDATA%\media-ninja there, before
  // the log is opened in it; if Windows won't move it (a file in it is open), the old folder is
  // used this time. Same as server/src/config/data-dir.ts, which node repeats (a no-op by then).
  static string DefaultDataDir() {
    string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
    string dir = Path.Combine(appData, "Kage Server");
    string legacy = Path.Combine(appData, "media-ninja");
    if (!Directory.Exists(dir) && Directory.Exists(legacy)) {
      try { Directory.Move(legacy, dir); } catch { return legacy; }
    }
    return dir;
  }

  static int ReadPort(string configFile) {
    string env = Env("PORT");
    int p;
    if (!string.IsNullOrEmpty(env) && int.TryParse(env, out p)) return p;
    try {
      if (File.Exists(configFile)) {
        var m = Regex.Match(File.ReadAllText(configFile), "\"port\"\\s*:\\s*(\\d+)");
        if (m.Success) return int.Parse(m.Groups[1].Value);
      }
    } catch { }
    return 18470;
  }

  static string FindNode(string[] args, string releaseDir) {
    for (int i = 0; i + 1 < args.Length; i++)
      if (args[i] == "--node" && File.Exists(args[i + 1])) return args[i + 1];
    string bundled = Path.Combine(releaseDir, @"node\node.exe");
    if (File.Exists(bundled)) return bundled;
    foreach (string dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';')) {
      try { string c = Path.Combine(dir.Trim().Trim('"'), "node.exe"); if (File.Exists(c)) return c; } catch { }
    }
    foreach (Environment.SpecialFolder f in new[] { Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86 }) {
      string c = Path.Combine(Environment.GetFolderPath(f), @"nodejs\node.exe");
      if (File.Exists(c)) return c;
    }
    return null;
  }

  // The embedded .ico (desktop-electron/build/icon.ico) stores PNG images, which System.Drawing.Icon
  // can't decode on .NET Framework (it draws noise), so pick the entry ourselves: the smallest one
  // at least `size` wide, decoded as a PNG (or as a classic icon entry otherwise).
  static Image LoadIconImage(int size) {
    try {
      byte[] data;
      using (var stream = typeof(TrayApp).Assembly.GetManifestResourceStream("tray.ico")) {
        if (stream == null) return SystemIcons.Application.ToBitmap();
        data = new byte[stream.Length];
        int read = 0;
        while (read < data.Length) read += stream.Read(data, read, data.Length - read);
      }
      int count = BitConverter.ToUInt16(data, 4), best = -1, bestWidth = 0;
      for (int i = 0; i < count; i++) {
        int w = data[6 + 16 * i] == 0 ? 256 : data[6 + 16 * i];
        bool better = best < 0 || (bestWidth < size ? w > bestWidth : (w >= size && w < bestWidth));
        if (better) { best = i; bestWidth = w; }
      }
      int length = (int)BitConverter.ToUInt32(data, 6 + 16 * best + 8);
      int offset = (int)BitConverter.ToUInt32(data, 6 + 16 * best + 12);
      if (data[offset] == 0x89 && data[offset + 1] == (byte)'P') {
        using (var png = new MemoryStream(data, offset, length)) using (var img = Image.FromStream(png)) return new Bitmap(img);
      }
      using (var ico = new MemoryStream(data)) using (var icon = new Icon(ico, size, size)) return icon.ToBitmap();
    } catch {
      return SystemIcons.Application.ToBitmap();
    }
  }

  static Icon WithDot(Image baseIcon, Color color) {
    Size size = SystemInformation.SmallIconSize;
    using (var bmp = new Bitmap(size.Width, size.Height))
    using (var g = Graphics.FromImage(bmp)) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.InterpolationMode = InterpolationMode.HighQualityBicubic;
      g.DrawImage(baseIcon, new Rectangle(Point.Empty, size));
      int d = Math.Max(6, (int)Math.Round(size.Width * 0.42));
      var r = new Rectangle(size.Width - d, size.Height - d, d - 1, d - 1);
      using (var b = new SolidBrush(color)) g.FillEllipse(b, r);
      using (var pen = new Pen(Color.White, Math.Max(1f, size.Width / 16f))) g.DrawEllipse(pen, r);
      IntPtr h = bmp.GetHicon();
      Icon icon = (Icon)Icon.FromHandle(h).Clone();
      DestroyIcon(h);
      return icon;
    }
  }

  [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr handle);
}

// Kill-on-close job holding just node (its own children break away silently, so things it opens
// for you, like a file in its default app, aren't killed with it).
class Job : IDisposable {
  IntPtr handle;

  public Job() {
    handle = CreateJobObject(IntPtr.Zero, null);
    var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
    info.BasicLimitInformation.LimitFlags = 0x2000 /* KILL_ON_JOB_CLOSE */ | 0x1000 /* SILENT_BREAKAWAY_OK */;
    int len = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
    IntPtr ptr = Marshal.AllocHGlobal(len);
    try {
      Marshal.StructureToPtr(info, ptr, false);
      SetInformationJobObject(handle, 9 /* ExtendedLimitInformation */, ptr, (uint)len);
    } finally { Marshal.FreeHGlobal(ptr); }
  }

  public void Add(Process p) { AssignProcessToJobObject(handle, p.Handle); }

  public void Dispose() {
    if (handle != IntPtr.Zero) { CloseHandle(handle); handle = IntPtr.Zero; }
  }

  [StructLayout(LayoutKind.Sequential)]
  struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
    public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
    public uint LimitFlags;
    public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
    public uint ActiveProcessLimit;
    public UIntPtr Affinity;
    public uint PriorityClass, SchedulingClass;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct IO_COUNTERS {
    public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
    public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
    public IO_COUNTERS IoInfo;
    public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
  }

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attrs, string name);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint length);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
}
