// Kage Server for Mac: the menu-bar app that runs the server, the Mac version of the Windows tray
// app (scripts/tray/KageServer.cs). It starts node with the server, logs its output to
// ~/Library/Application Support/Kage Server/logs/server.log, restarts it after a crash (gives up
// after 5 crashes in 10 minutes), and its menu has Open Kage, the addresses other devices connect
// to, Start at login, and Quit.
//
// Layout (scripts/mac/pack-server-mac.sh):
//   Kage Server.app/Contents/MacOS/KageServer          this app
//   Kage Server.app/Contents/Resources/kage/node/node  node
//   Kage Server.app/Contents/Resources/kage/server     the server (dist/main.js), web, kage-tv, ...
//
// Built with: swiftc -O -target arm64-apple-macos14 KageServer.swift -o KageServer
// SIGTERM (the server's self-update, platform/install.ts) stops node and quits.
import AppKit
import Darwin
import ServiceManagement

enum ServerState { case starting, running, notAnswering, restarting, stopped, crashed, portBusy }

final class App: NSObject, NSApplicationDelegate, NSMenuDelegate {
  let kageDir = Bundle.main.resourceURL!.appendingPathComponent("kage")
  lazy var serverDir = kageDir.appendingPathComponent("server")
  lazy var mainJs = serverDir.appendingPathComponent("dist/main.js")
  lazy var nodeBin = kageDir.appendingPathComponent("node/node")
  let dataDir: URL = {
    if let dir = App.env("DATA") { return URL(fileURLWithPath: dir) }
    let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    return support.appendingPathComponent("Kage Server")  // server/src/config/data-dir.ts
  }()
  lazy var logURL = dataDir.appendingPathComponent("logs/server.log")
  lazy var port: Int = readPort()
  lazy var versionText: String = (try? String(contentsOf: kageDir.appendingPathComponent("VERSION.txt"), encoding: .utf8))?
    .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

  var statusItem: NSStatusItem!
  let menu = NSMenu()
  let headerItem = NSMenuItem(title: "", action: nil, keyEquivalent: "")
  let ffmpegItem = NSMenuItem(title: "", action: #selector(openSettings), keyEquivalent: "")
  let toggleItem = NSMenuItem(title: "Stop server", action: #selector(toggleServer), keyEquivalent: "")
  let loginItem = NSMenuItem(title: "Start at login", action: #selector(toggleLogin), keyEquivalent: "")
  var addressItems: [NSMenuItem] = []

  var proc: Process?
  var logHandle: FileHandle?
  var state = ServerState.stopped
  var crashes: [Date] = []
  var restartAt: Date?
  var everHealthy = false
  var checking = false
  var ffmpegMissing = false
  var ffmpegGetting = false
  var ffmpegWarned = false
  var ticks = 0
  var quitting = false
  var sigterm: DispatchSourceSignal?

  static func env(_ name: String) -> String? {
    for prefix in ["KAGE_", "MEDIA_NINJA_", "MN_"] {
      if let value = ProcessInfo.processInfo.environment[prefix + name], !value.isEmpty { return value }
    }
    return nil
  }

  func applicationDidFinishLaunching(_ note: Notification) {
    // One at a time: a second copy (opened again from Applications) just opens Kage.
    let others = NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "")
      .filter { $0.processIdentifier != getpid() }
    if !others.isEmpty {
      openURL("http://localhost:\(port)/")
      NSApp.terminate(nil)
      return
    }
    try? FileManager.default.createDirectory(at: logURL.deletingLastPathComponent(), withIntermediateDirectories: true)

    signal(SIGTERM, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    source.setEventHandler { [weak self] in
      self?.log("asked to quit (SIGTERM)")
      self?.quit()
    }
    source.resume()
    sigterm = source

    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    statusItem.button?.toolTip = "Kage Server"
    buildMenu()
    statusItem.menu = menu

    firstLaunchLoginItem()
    Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }

    if portOpen() {
      log("port \(port) already in use; leaving the existing server alone")
      setState(.portBusy)
      return
    }
    startNode()
  }

  // MARK: menu

  func buildMenu() {
    menu.delegate = self
    headerItem.isEnabled = false
    menu.addItem(headerItem)
    if !versionText.isEmpty {
      let version = NSMenuItem(title: versionText, action: nil, keyEquivalent: "")
      version.isEnabled = false
      menu.addItem(version)
    }
    menu.addItem(.separator())
    let open = NSMenuItem(title: "Open Kage", action: #selector(openKage), keyEquivalent: "o")
    open.target = self
    menu.addItem(open)
    ffmpegItem.target = self
    ffmpegItem.isHidden = true
    menu.addItem(ffmpegItem)
    menu.addItem(.separator())
    // Addresses go here, filled in when the menu opens (menuWillOpen).
    let restart = NSMenuItem(title: "Restart server", action: #selector(restartServer), keyEquivalent: "")
    restart.target = self
    menu.addItem(restart)
    toggleItem.target = self
    menu.addItem(toggleItem)
    loginItem.target = self
    menu.addItem(loginItem)
    let logs = NSMenuItem(title: "Show log", action: #selector(showLog), keyEquivalent: "")
    logs.target = self
    menu.addItem(logs)
    menu.addItem(.separator())
    let quit = NSMenuItem(title: "Quit (stops the server)", action: #selector(quitClicked), keyEquivalent: "q")
    quit.target = self
    menu.addItem(quit)
  }

  func menuWillOpen(_ menu: NSMenu) {
    loginItem.state = SMAppService.mainApp.status == .enabled ? .on : .off
    for item in addressItems { menu.removeItem(item) }
    addressItems = []
    var at = menu.index(of: ffmpegItem) + 2  // after the separator below Open / ffmpeg
    let header = NSMenuItem(title: "Connect from other devices (click to copy):", action: nil, keyEquivalent: "")
    header.isEnabled = false
    addressItems.append(header)
    let found = App.lanAddresses()
    if found.isEmpty {
      let none = NSMenuItem(title: "    No network connection", action: nil, keyEquivalent: "")
      none.isEnabled = false
      addressItems.append(none)
    }
    for (ip, label) in found {
      let url = "http://\(ip):\(port)"
      let item = NSMenuItem(title: "    \(url)" + (label.isEmpty ? "" : "   (\(label))"), action: #selector(copyAddress(_:)), keyEquivalent: "")
      item.target = self
      item.representedObject = url
      addressItems.append(item)
    }
    addressItems.append(.separator())
    for item in addressItems {
      menu.insertItem(item, at: at)
      at += 1
    }
  }

  @objc func openKage() { openURL("http://localhost:\(port)/") }
  @objc func openSettings() { openURL("http://localhost:\(port)/settings#server") }
  @objc func showLog() { NSWorkspace.shared.activateFileViewerSelecting([logURL]) }
  @objc func quitClicked() { quit() }

  @objc func copyAddress(_ sender: NSMenuItem) {
    guard let url = sender.representedObject as? String else { return }
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(url, forType: .string)
  }

  @objc func restartServer() {
    stopNode()
    crashes = []
    startNode()
  }

  @objc func toggleServer() {
    if proc != nil || state == .restarting {
      stopNode()
      setState(.stopped)
    } else {
      crashes = []
      startNode()
    }
  }

  @objc func toggleLogin() {
    do {
      if SMAppService.mainApp.status == .enabled {
        try SMAppService.mainApp.unregister()
      } else {
        try SMAppService.mainApp.register()
      }
    } catch {
      alert("Couldn't change Start at login", error.localizedDescription)
    }
  }

  /// The first time: start at login, like the Windows installer does. Turned off in the menu, it stays off.
  func firstLaunchLoginItem() {
    let key = "loginItemSet"
    guard !UserDefaults.standard.bool(forKey: key) else { return }
    UserDefaults.standard.set(true, forKey: key)
    do { try SMAppService.mainApp.register() } catch { log("couldn't add the login item: \(error.localizedDescription)") }
  }

  // MARK: node

  func startNode() {
    guard proc == nil else { return }
    if portOpen() {
      setState(.portBusy)
      notify("Kage Server", "Port \(port) is in use by another server. Stop it first.")
      return
    }
    guard FileManager.default.fileExists(atPath: mainJs.path), FileManager.default.isExecutableFile(atPath: nodeBin.path) else {
      log("missing \(mainJs.path) or \(nodeBin.path)")
      setState(.crashed)
      return
    }
    rotateLog()
    log("starting \(nodeBin.path) \(mainJs.path)")
    if !FileManager.default.fileExists(atPath: logURL.path) { FileManager.default.createFile(atPath: logURL.path, contents: nil) }
    guard let handle = try? FileHandle(forWritingTo: logURL) else { setState(.crashed); return }
    handle.seekToEndOfFile()
    logHandle = handle

    let p = Process()
    p.executableURL = nodeBin
    p.arguments = [mainJs.path]
    p.currentDirectoryURL = serverDir
    var environment = ProcessInfo.processInfo.environment
    environment["NODE_ENV"] = "production"
    p.environment = environment
    p.standardOutput = handle
    p.standardError = handle
    p.terminationHandler = { [weak self] ended in
      DispatchQueue.main.async { self?.onExited(ended) }
    }
    do {
      try p.run()
      proc = p
      everHealthy = false
      setState(.starting)
    } catch {
      log("could not start node: \(error.localizedDescription)")
      setState(.crashed)
    }
  }

  /// Stops node and waits for it (up to 10 s, then kills it); no restart.
  func stopNode() {
    guard let p = proc else { return }
    proc = nil
    log("stopping the server")
    p.terminationHandler = nil
    p.terminate()
    let deadline = Date().addingTimeInterval(10)
    while p.isRunning && Date() < deadline { usleep(100_000) }
    if p.isRunning { kill(p.processIdentifier, SIGKILL) }
    closeLog()
    log("server stopped")
  }

  func onExited(_ p: Process) {
    guard p === proc else { return }
    proc = nil
    closeLog()
    let code = p.terminationStatus
    log("server exited with code \(code)")
    if quitting { return }
    if code == 0 && p.terminationReason == .exit {
      setState(.stopped)
      return
    }
    let now = Date()
    crashes = crashes.filter { now.timeIntervalSince($0) < 600 } + [now]
    if crashes.count >= 5 {
      log("crashed 5 times in 10 minutes; not restarting again")
      setState(.crashed)
      notify("Kage Server stopped", "It crashed 5 times in 10 minutes. See the log; choose Start server to try again.")
      return
    }
    restartAt = now.addingTimeInterval(5)
    setState(.restarting)
  }

  func tick() {
    ticks += 1
    if state == .restarting, let at = restartAt, Date() >= at {
      restartAt = nil
      if portOpen() {
        log("port \(port) taken while restarting; leaving it")
        setState(.portBusy)
      } else {
        startNode()
      }
    }
    if proc != nil && !checking && (state == .starting || ticks % 5 == 0) { checkHealth() }
  }

  func checkHealth() {
    checking = true
    var request = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/api/health")!)
    request.timeoutInterval = 3
    URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
      DispatchQueue.main.async {
        guard let self else { return }
        self.checking = false
        guard self.proc != nil else { return }
        let ok = (response as? HTTPURLResponse)?.statusCode == 200
        if ok, let data, let health = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
          self.ffmpegMissing = (health["ffmpeg"] as? Bool) == false
          self.ffmpegGetting = (health["ffmpegInstall"] as? String) == "downloading"
          self.everHealthy = true
          self.setState(.running)
          self.ffmpegShow()
        } else if self.everHealthy {
          self.setState(.notAnswering)
        }
      }
    }.resume()
  }

  /// The server downloads its own ffmpeg the first time; if that fails, say so once (ffmpeg-fetch).
  func ffmpegShow() {
    ffmpegItem.isHidden = !ffmpegMissing
    ffmpegItem.title = ffmpegGetting ? "Getting ffmpeg…" : "ffmpeg missing: see Settings"
    ffmpegItem.isEnabled = !ffmpegGetting
    guard ffmpegMissing, !ffmpegGetting, !ffmpegWarned else { return }
    ffmpegWarned = true
    notify("Kage Server needs ffmpeg", "Kage couldn't download ffmpeg, which scanning and playback need. Choose “ffmpeg missing” in its menu to see why and try again.")
  }

  func setState(_ next: ServerState) {
    state = next
    let text: String
    switch next {
    case .running: text = "Running on port \(port)"
    case .starting: text = "Starting…"
    case .notAnswering: text = "Running, not answering"
    case .restarting: text = "Crashed, restarting…"
    case .crashed: text = "Stopped after crashing"
    case .portBusy: text = "Stopped: port \(port) is in use"
    case .stopped: text = "Stopped"
    }
    headerItem.title = "Server: \(text)"
    toggleItem.title = proc != nil || next == .restarting ? "Stop server" : "Start server"
    statusItem.button?.image = App.icon(dot: App.dotColor(next))
    statusItem.button?.toolTip = "Kage Server: \(text)"
  }

  func quit() {
    quitting = true
    stopNode()
    NSApp.terminate(nil)
  }

  func applicationWillTerminate(_ note: Notification) {
    quitting = true
    stopNode()
  }

  // MARK: helpers

  func readPort() -> Int {
    if let value = App.env("PORT"), let port = Int(value) { return port }
    let config = dataDir.appendingPathComponent("config.json")
    if let data = try? Data(contentsOf: config),
       let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let port = json["port"] as? Int, port > 0 { return port }
    return 18470
  }

  func portOpen() -> Bool {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { return false }
    defer { close(fd) }
    var addr = sockaddr_in()
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = in_port_t(UInt16(port).bigEndian)
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")
    let result = withUnsafePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
    }
    return result == 0
  }

  /// IPv4 addresses other devices can use, with Tailscale named; no loopback, link-local or VM bridges.
  static func lanAddresses() -> [(String, String)] {
    var result: [(String, String)] = []
    var list: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&list) == 0, let first = list else { return result }
    defer { freeifaddrs(list) }
    for ptr in sequence(first: first, next: { $0.pointee.ifa_next }) {
      let entry = ptr.pointee
      guard let addr = entry.ifa_addr, addr.pointee.sa_family == UInt8(AF_INET) else { continue }
      let flags = Int32(entry.ifa_flags)
      guard flags & IFF_UP != 0, flags & IFF_LOOPBACK == 0 else { continue }
      let name = String(cString: entry.ifa_name)
      if name.hasPrefix("bridge") || name.hasPrefix("vmenet") || name.hasPrefix("awdl") || name.hasPrefix("llw") { continue }
      var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
      guard getnameinfo(addr, socklen_t(addr.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 else { continue }
      let ip = String(cString: host)
      if ip.hasPrefix("169.254.") { continue }
      // Tailscale hands out 100.64.0.0/10 on a utun interface.
      let parts = ip.split(separator: ".").compactMap { Int($0) }
      let tailscale = name.hasPrefix("utun") && parts.count == 4 && parts[0] == 100 && (64...127).contains(parts[1])
      if name.hasPrefix("utun") && !tailscale { continue }
      result.append((ip, tailscale ? "Tailscale" : ""))
    }
    return result
  }

  static func dotColor(_ state: ServerState) -> NSColor? {
    switch state {
    case .running: return nil
    case .starting, .restarting, .notAnswering: return NSColor(red: 0.90, green: 0.63, blue: 0.08, alpha: 1)
    case .crashed: return NSColor(red: 0.84, green: 0.20, blue: 0.16, alpha: 1)
    case .stopped, .portBusy: return NSColor(white: 0.55, alpha: 1)
    }
  }

  /// Kage's mark as a menu-bar glyph (a ring, and the mask's band with two eyes), plus a status dot
  /// when the server isn't running. Without a dot it's a template image, so it follows the menu bar.
  static func icon(dot: NSColor?) -> NSImage {
    // Drawn in the mark's own 100 x 100 units (kage-mark.svg), y down.
    let scale: CGFloat = 0.18
    let p = { (x: CGFloat, y: CGFloat) in NSPoint(x: x * scale, y: y * scale) }
    let image = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { _ in
      NSColor.black.setStroke()
      NSColor.black.setFill()
      let ring = NSBezierPath(ovalIn: NSRect(origin: p(7, 7), size: NSSize(width: 86 * scale, height: 86 * scale)))
      ring.lineWidth = 9 * scale
      ring.stroke()
      NSGraphicsContext.saveGraphicsState()
      NSBezierPath(ovalIn: NSRect(origin: p(14, 14), size: NSSize(width: 72 * scale, height: 72 * scale))).addClip()
      let band = NSBezierPath(rect: NSRect(origin: p(10, 38), size: NSSize(width: 80 * scale, height: 24 * scale)))
      band.windingRule = .evenOdd
      for eye in [[p(26, 44), p(46, 50), p(45, 55), p(28, 54)], [p(54, 50), p(74, 44), p(72, 54), p(55, 55)]] {
        band.move(to: eye[0])
        for point in eye.dropFirst() { band.line(to: point) }
        band.close()
      }
      band.fill()
      NSGraphicsContext.restoreGraphicsState()
      if let dot {
        dot.setFill()
        NSBezierPath(ovalIn: NSRect(x: 11, y: 11, width: 7, height: 7)).fill()
      }
      return true
    }
    image.isTemplate = dot == nil
    return image
  }

  func openURL(_ url: String) {
    if let target = URL(string: url) { NSWorkspace.shared.open(target) }
  }

  func notify(_ title: String, _ text: String) {
    // A plain alert: notifications would need the user's permission first.
    NSApp.activate(ignoringOtherApps: true)
    alert(title, text)
  }

  func alert(_ title: String, _ text: String) {
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = text
    alert.runModal()
  }

  func log(_ message: String) {
    let stamp = ISO8601DateFormatter.string(from: Date(), timeZone: .current, formatOptions: [.withFullDate, .withFullTime, .withSpaceBetweenDateAndTime])
    let line = "\(stamp) [menu] \(message)\n"
    if let handle = logHandle {
      handle.write(line.data(using: .utf8)!)
    } else if let handle = try? FileHandle(forWritingTo: logURL) {
      handle.seekToEndOfFile()
      handle.write(line.data(using: .utf8)!)
      try? handle.close()
    } else {
      try? line.data(using: .utf8)!.write(to: logURL)
    }
  }

  func closeLog() {
    try? logHandle?.close()
    logHandle = nil
  }

  func rotateLog() {
    guard let size = (try? FileManager.default.attributesOfItem(atPath: logURL.path))?[.size] as? Int, size > 5 * 1024 * 1024 else { return }
    let old = logURL.appendingPathExtension("old")
    try? FileManager.default.removeItem(at: old)
    try? FileManager.default.moveItem(at: logURL, to: old)
  }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
