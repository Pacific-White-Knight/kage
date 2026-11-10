// Media Ninja — Qt + libmpv desktop shell (see desktop-qt/PLAN.md).
//
//   media-ninja-qt.exe                       the app, UI from the server (default http://127.0.0.1:18470)
//   media-ninja-qt.exe --play <file>         Phase 0 test: play a file under the overlay test page
//   media-ninja-qt.exe --hdr-info            list displays and their HDR state, then exit
//   media-ninja-qt.exe --hdr on|off          switch "Use HDR" on the primary display, then exit
//   --ui <url>  --overlay  --fullscreen  --mpv name=value (repeatable)

#include "AppLog.h"
#include "Bridge.h"
#include "DisplayMode.h"
#include "HdrSwitch.h"
#include "MpvPlayer.h"
#include "VideoWindow.h"
#include "WindowPair.h"

#include <QApplication>
#include <QCommandLineParser>
#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QIcon>
#include <QLocalServer>
#include <QLocalSocket>
#include <QMenu>
#include <QProcess>
#include <QSystemTrayIcon>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickWindow>
#include <QSettings>
#include <QStandardPaths>
#include <QTextStream>
#include <QTimer>
#include <QWebEngineScript>
#include <QtWebEngineQuick/QQuickWebEngineProfile>
#include <QtWebEngineQuick/qtwebenginequickglobal.h>

#include <atomic>
#include <windows.h>
#include <shobjidl.h>

namespace {

QString dataDir()
{
  // Same root as the server (%APPDATA%\media-ninja), in its own folder.
  return QDir(qEnvironmentVariable("APPDATA")).filePath(QStringLiteral("media-ninja/qt"));
}

struct GraphicsStart
{
  QString mode;
  bool reverted = false;
};

void envAppend(const char *name, const QByteArray &value)
{
  QByteArray current = qgetenv(name);
  qputenv(name, current.isEmpty() ? value : current + ' ' + value);
}

// Settings > Playback > Graphics (qt.ini [graphics] mode). It has to be applied before Qt and the
// web engine start, so it's read here and passed on as their environment variables. Variables
// already set in the environment win.
//   standard  Qt Quick on Direct3D 11, the web engine on its default (ANGLE on D3D11)
//   opengl    Qt Quick on OpenGL: fixed the black squares on an RTX 4090
//   vulkan    Qt Quick on Vulkan: another way for web pages to reach the window (QTBUG-142355:
//             the Direct3D 11 handoff shows unfinished or old frames on NVIDIA)
// This mode used to be "d3d12" (QSG_RHI_BACKEND=d3d12), but QtWebEngine can't share frames with
// Direct3D 12 and quietly switches Qt Quick to OpenGL, so it always ran on OpenGL ("Creating
// QRhi with backend OpenGL" with QSG_INFO=1). Saved "d3d12" is read as "opengl".
// (Pages-with-OpenGL and pages-without-GPU were tried too and dropped: no better, and
// pages-without-GPU crashed on the RTX 4090.)
// A mode that never got the window on screen (crashed or hung at start) goes back to standard on
// the next launch: "trial" is set here and cleared once the window has drawn.
GraphicsStart graphicsModeApply()
{
  QSettings ini(QDir(dataDir()).filePath(QStringLiteral("qt.ini")), QSettings::IniFormat);
  GraphicsStart start;
  start.mode = ini.value(QStringLiteral("graphics/mode"), QStringLiteral("standard")).toString();
  if (start.mode == QLatin1String("d3d12")) {
    start.mode = QStringLiteral("opengl");  // what it always ran as (see above)
    ini.setValue(QStringLiteral("graphics/mode"), start.mode);
  }
  if (!Bridge::graphicsModes().contains(start.mode)) {
    start.mode = QStringLiteral("standard");  // a mode from an earlier version that's gone now
    ini.setValue(QStringLiteral("graphics/mode"), start.mode);
  }
  if (start.mode != QLatin1String("standard") && ini.value(QStringLiteral("graphics/trial")).toBool()) {
    start.mode = QStringLiteral("standard");
    start.reverted = true;
    ini.setValue(QStringLiteral("graphics/mode"), start.mode);
  }
  ini.setValue(QStringLiteral("graphics/trial"), start.mode != QLatin1String("standard"));
  ini.sync();

  const auto rhi = [](const char *backend) {
    if (!qEnvironmentVariableIsSet("QSG_RHI_BACKEND")) qputenv("QSG_RHI_BACKEND", backend);
  };
  if (start.mode == QLatin1String("opengl")) rhi("opengl");
  if (start.mode == QLatin1String("vulkan")) rhi("vulkan");

  // QtWebEngine never learns the display's refresh rate for its frame clock, so pages animate and
  // scroll at 60 fps; on a 120 / 165 Hz display each frame then shows for an uneven 2 or 3
  // refreshes and scrolling judders. Unlimited: the page draws whenever it changes and Qt shows
  // the newest frame at each refresh. Costs CPU/GPU only while something on the page moves.
  if (ini.value(QStringLiteral("graphics/unlimitedFps"), true).toBool())
    envAppend("QTWEBENGINE_CHROMIUM_FLAGS", "--disable-frame-rate-limit");
  return start;
}

QString serverUrl()
{
  QString url = qEnvironmentVariable("MEDIA_NINJA_URL").trimmed();
  if (url.isEmpty()) {
    QFile file(QDir(QCoreApplication::applicationDirPath()).filePath(QStringLiteral("server.url")));
    if (file.open(QIODevice::ReadOnly | QIODevice::Text)) url = QString::fromUtf8(file.readAll()).trimmed();
  }
  if (url.isEmpty()) url = QStringLiteral("http://127.0.0.1:18470");
  while (url.endsWith(QLatin1Char('/'))) url.chop(1);
  return url;
}

QString resourceText(const QString &path)
{
  QFile file(path);
  if (!file.open(QIODevice::ReadOnly)) {
    qCritical().noquote() << "missing resource" << path;
    return {};
  }
  return QString::fromUtf8(file.readAll());
}

/** Persistent profile: the login cookie and saved filters (localStorage "mn-views") survive restarts. */
QQuickWebEngineProfile *profileCreate(QObject *parent)
{
  auto *profile = new QQuickWebEngineProfile(parent);
  profile->setStorageName(QStringLiteral("media-ninja"));
  profile->setOffTheRecord(false);
  profile->setPersistentStoragePath(QDir(dataDir()).filePath(QStringLiteral("web")));
  profile->setCachePath(QDir(dataDir()).filePath(QStringLiteral("web-cache")));
  profile->setPersistentCookiesPolicy(QQuickWebEngineProfile::ForcePersistentCookies);

  // window.mediaNinja must exist before React boots (main.tsx checks it once, at startup).
  QWebEngineScript shim;
  shim.setName(QStringLiteral("media-ninja-bridge"));
  shim.setInjectionPoint(QWebEngineScript::DocumentCreation);
  shim.setWorldId(QWebEngineScript::MainWorld);
  shim.setRunsOnSubFrames(false);
  shim.setSourceCode(resourceText(QStringLiteral(":/qtwebchannel/qwebchannel.js")) + QStringLiteral("\n")
                     + resourceText(QStringLiteral(":/js/bridge-shim.js")));
  QObject *scripts = profile->property("userScripts").value<QObject *>();
  if (!scripts || !QMetaObject::invokeMethod(scripts, "insert", Q_ARG(QWebEngineScript, shim))) {
    qCritical() << "could not install the bridge script";
  }
  return profile;
}

int hdrCommand(const QString &arg)
{
  QTextStream out(stdout);
  const QList<HdrDisplay> displays = HdrSwitch::displays();
  if (arg == QLatin1String("info")) {
    for (const HdrDisplay &d : displays) {
      out << d.gdiName << "  " << d.monitorName << "  hdrSupported=" << d.hdrSupported << " hdrOn=" << d.hdrOn
          << " advancedColorActive=" << d.advancedColorActive << " bitsPerColor=" << d.bitsPerColor
          << " colorMode=" << d.colorMode << " api24h2=" << d.api24h2 << "\n";
    }
    if (displays.isEmpty()) out << "no active displays reported\n";
    return 0;
  }
  const bool on = arg == QLatin1String("on");
  MONITORINFOEXW info = {};
  info.cbSize = sizeof(info);
  GetMonitorInfoW(MonitorFromPoint({0, 0}, MONITOR_DEFAULTTOPRIMARY), &info);
  const QString primary = QString::fromWCharArray(info.szDevice);
  for (const HdrDisplay &d : displays) {
    if (d.gdiName.compare(primary, Qt::CaseInsensitive) != 0) continue;
    if (!d.hdrSupported) {
      out << d.gdiName << " does not support HDR\n";
      return 2;
    }
    const bool done = HdrSwitch::setHdr(d, on);
    out << d.gdiName << " HDR " << (on ? "on" : "off") << (done ? " ok" : " FAILED") << "\n";
    return done ? 0 : 1;
  }
  out << "primary display not found\n";
  return 1;
}

} // namespace

namespace {

/** One running copy per data folder: the local socket's name is derived from it. */
QString instanceName()
{
  const QByteArray hash = QCryptographicHash::hash(dataDir().toLower().toUtf8(), QCryptographicHash::Sha1).toHex().left(12);
  return QStringLiteral("media-ninja-qt-") + QString::fromLatin1(hash);
}

/** If another copy is running, ask it to come to the front and return true. */
bool otherInstanceShow()
{
  QLocalSocket socket;
  socket.connectToServer(instanceName());
  if (!socket.waitForConnected(500)) return false;
  AllowSetForegroundWindow(ASFW_ANY);  // let the running copy take the foreground
  socket.write("show\n");
  socket.flush();
  socket.waitForBytesWritten(500);
  socket.disconnectFromServer();
  return true;
}

} // namespace

int main(int argc, char *argv[])
{
  // Its own taskbar identity (Electron uses com.kage.app), so the two apps don't group.
  SetCurrentProcessExplicitAppUserModelID(L"com.kage.qt");
  AppLog::consoleAttach();
  QCoreApplication::setOrganizationName(QStringLiteral("media-ninja"));
  QCoreApplication::setApplicationName(QStringLiteral("media-ninja-qt"));
#ifdef MN_DEV
  // Dev builds: DevTools protocol for the web UI (same idea as Electron's 9222), loopback only.
  // Release builds only open it if QTWEBENGINE_REMOTE_DEBUGGING is set.
  if (!qEnvironmentVariableIsSet("QTWEBENGINE_REMOTE_DEBUGGING")) qputenv("QTWEBENGINE_REMOTE_DEBUGGING", "127.0.0.1:9223");
#endif

  // The UI window is per-pixel transparent so mpv's video shows through the player page. It uses
  // Windows' standard layered-window path (like Plex). QT_QPA_DISABLE_REDIRECTION_SURFACE=1
  // (DirectComposition) was tried and caused black squares and stale, jumping frames on NVIDIA
  // GPUs (RTX 4090 and 5090), so it is no longer set.
  const GraphicsStart graphics = graphicsModeApply();
  QtWebEngineQuick::initialize();
  QQuickWindow::setDefaultAlphaBuffer(true);
  QApplication app(argc, argv);
  app.setWindowIcon(QIcon(QStringLiteral(":/icons/icon.png")));
  AppLog::install(dataDir());
  qInfo().noquote() << "graphics mode" << graphics.mode << (graphics.reverted ? "(the saved mode failed to start last time)" : "")
                    << "QSG_RHI_BACKEND=" + qEnvironmentVariable("QSG_RHI_BACKEND")
                    << "QTWEBENGINE_CHROMIUM_FLAGS=" + qEnvironmentVariable("QTWEBENGINE_CHROMIUM_FLAGS");

  QCommandLineParser parser;
  parser.setApplicationDescription(QStringLiteral("Media Ninja desktop (Qt + libmpv)"));
  parser.addHelpOption();
  QCommandLineOption uiOpt(QStringLiteral("ui"), QStringLiteral("Web UI URL."), QStringLiteral("url"));
  QCommandLineOption playOpt(QStringLiteral("play"), QStringLiteral("File or URL to play at start."), QStringLiteral("path"));
  QCommandLineOption startOpt(QStringLiteral("start"), QStringLiteral("Start position, seconds."), QStringLiteral("seconds"));
  QCommandLineOption overlayOpt(QStringLiteral("overlay"), QStringLiteral("Load the Phase 0 overlay test page."));
  QCommandLineOption fullOpt(QStringLiteral("fullscreen"), QStringLiteral("Start fullscreen."));
  QCommandLineOption mpvOpt(QStringLiteral("mpv"), QStringLiteral("Extra mpv option (name=value), repeatable."), QStringLiteral("option"));
  QCommandLineOption hdrInfoOpt(QStringLiteral("hdr-info"), QStringLiteral("Print displays' HDR state and exit."));
  QCommandLineOption hdrOpt(QStringLiteral("hdr"), QStringLiteral("Switch HDR on the primary display and exit."), QStringLiteral("on|off"));
  parser.addOptions({uiOpt, playOpt, startOpt, overlayOpt, fullOpt, mpvOpt, hdrInfoOpt, hdrOpt});
  parser.process(app);

  if (parser.isSet(hdrInfoOpt)) return hdrCommand(QStringLiteral("info"));
  if (parser.isSet(hdrOpt)) return hdrCommand(parser.value(hdrOpt).toLower());

  // Already running: bring that window to the front instead of opening a second copy.
  if (otherInstanceShow()) {
    qInfo() << "already running; asked it to come to the front";
    return 0;
  }
  QLocalServer instanceServer;
  QLocalServer::removeServer(instanceName());  // stale socket from a crash
  instanceServer.listen(instanceName());

  QSettings settings(QDir(dataDir()).filePath(QStringLiteral("qt.ini")), QSettings::IniFormat);

  VideoWindow video;
  video.create();
  MpvPlayer player;
  if (!player.start(video.winId(), parser.values(mpvOpt))) return 1;

  DisplayMode display(&player);
  Bridge bridge(&player, &display, &settings);
  bridge.settingsApply();
  bridge.setGraphicsActive(graphics.mode, graphics.reverted,
                           qEnvironmentVariable("QTWEBENGINE_CHROMIUM_FLAGS").contains(QLatin1String("--disable-frame-rate-limit")));
  QQuickWebEngineProfile *profile = profileCreate(&app);
  bridge.setProfile(profile);
  const bool overlay = parser.isSet(overlayOpt) || (parser.isSet(playOpt) && !parser.isSet(uiOpt));
  const QString uiUrl = overlay ? QStringLiteral("qrc:/phase0/overlay.html")
                                : (parser.isSet(uiOpt) ? parser.value(uiOpt) : serverUrl());
  qInfo().noquote() << "UI" << uiUrl;

  QQmlApplicationEngine engine;
  engine.rootContext()->setContextProperty(QStringLiteral("mnProfile"), profile);
  engine.rootContext()->setContextProperty(QStringLiteral("mnBridge"), &bridge);
  engine.rootContext()->setContextProperty(QStringLiteral("mnUiUrl"), uiUrl);
  engine.load(QUrl(QStringLiteral("qrc:/qml/UiWindow.qml")));
  auto *ui = engine.rootObjects().isEmpty() ? nullptr : qobject_cast<QQuickWindow *>(engine.rootObjects().first());
  if (!ui) {
    qCritical() << "UI window failed to load";
    return 1;
  }

  // MN_QT_DIAG=1: log the UI window's frames per second (renders vs. swaps, on the render thread)
  // next to mpv's clock. Qt only draws when the page changes, so 0/s on a still page is normal.
  if (qEnvironmentVariableIsSet("MN_QT_DIAG")) {
    static std::atomic<int> renders{0}, swaps{0};
    QObject::connect(ui, &QQuickWindow::beforeRendering, ui, [] { ++renders; }, Qt::DirectConnection);
    QObject::connect(ui, &QQuickWindow::frameSwapped, ui, [] { ++swaps; }, Qt::DirectConnection);
    auto *diag = new QTimer(&app);
    QObject::connect(diag, &QTimer::timeout, ui, [ui, &player] {
      const int r = renders.exchange(0), s = swaps.exchange(0);
      qInfo().noquote() << QStringLiteral("ui render %1/s swapped %2/s exposed=%3 mpv=%4")
                               .arg(r).arg(s).arg(ui->isExposed())
                               .arg(player.property(QStringLiteral("time-pos")).toDouble(), 0, 'f', 1);
    });
    diag->start(1000);
  }

  WindowPair pair(&video, ui, &settings);
  // What Qt Quick really runs on (QtWebEngine overrides some requested backends).
  const QSGRendererInterface::GraphicsApi api = QQuickWindow::graphicsApi();
  qInfo().noquote() << "Qt Quick graphics API:"
                    << (api == QSGRendererInterface::OpenGL       ? QStringLiteral("OpenGL")
                        : api == QSGRendererInterface::Vulkan     ? QStringLiteral("Vulkan")
                        : api == QSGRendererInterface::Direct3D11 ? QStringLiteral("Direct3D 11")
                                                                  : QString::number(int(api)));
  // OpenGL and Vulkan swapchains that exactly cover the monitor can be presented past the
  // compositor by the driver (see WindowPair's WM_NCCALCSIZE); Direct3D 11 doesn't need it.
  pair.setFullscreenInset(api == QSGRendererInterface::OpenGL || api == QSGRendererInterface::Vulkan);
  bridge.setPair(&pair);
  pair.show(parser.isSet(fullOpt));
  display.setWindow(reinterpret_cast<HWND>(ui->winId()));
  // HDR and refresh rate back to how they were, however the app ends.
  QObject::connect(&app, &QCoreApplication::aboutToQuit, &display, &DisplayMode::restoreAll);

  QObject::connect(&instanceServer, &QLocalServer::newConnection, &pair, [&instanceServer, &pair] {
    while (QLocalSocket *socket = instanceServer.nextPendingConnection()) {
      QObject::connect(socket, &QLocalSocket::disconnected, socket, &QObject::deleteLater);
      pair.bringToFront();
    }
  });

  // The window drew, so this graphics mode works: clear its "trial" (see graphicsModeApply).
  // SingleShotConnection drops the connection as the first frame is signalled. (A hand-rolled
  // disconnect inside the slot ran once per frame already queued: a maximised or fullscreen
  // start swaps several frames first, and the second run double-freed and crashed every start.)
  QObject::connect(ui, &QQuickWindow::frameSwapped, &app, [&settings] {
    QTimer::singleShot(3000, &settings, [&settings] {
      settings.setValue(QStringLiteral("graphics/trial"), false);
      settings.sync();
    });
  }, static_cast<Qt::ConnectionType>(Qt::QueuedConnection | Qt::SingleShotConnection));

  // Restart (Settings > Playback > Graphics, or the tray): free the single-instance name first,
  // so the new copy doesn't hand over to this one, then quit like the close button does.
  const auto restart = [&instanceServer, &pair] {
    instanceServer.close();
    QProcess::startDetached(QCoreApplication::applicationFilePath(), QCoreApplication::arguments().mid(1));
    pair.close();
  };
  QObject::connect(&bridge, &Bridge::restartRequested, &app, restart, Qt::QueuedConnection);

  // Tray icon, like Electron's: click or "Show" brings the window back, "Quit" quits.
  QSystemTrayIcon tray(QIcon(QStringLiteral(":/icons/icon.png")));
  tray.setToolTip(QStringLiteral("Media Ninja"));
  QMenu trayMenu;
  trayMenu.addAction(QStringLiteral("Show"), &pair, &WindowPair::bringToFront);
  // A way back if a graphics mode leaves the window unusable.
  if (graphics.mode != QLatin1String("standard")) {
    trayMenu.addAction(QStringLiteral("Reset graphics and restart"), &pair, [&settings, restart] {
      settings.setValue(QStringLiteral("graphics/mode"), QStringLiteral("standard"));
      settings.sync();
      restart();
    });
  }
  trayMenu.addAction(QStringLiteral("Quit"), &pair, &WindowPair::close);
  tray.setContextMenu(&trayMenu);
  QObject::connect(&tray, &QSystemTrayIcon::activated, &pair, [&pair](QSystemTrayIcon::ActivationReason reason) {
    if (reason == QSystemTrayIcon::Trigger || reason == QSystemTrayIcon::DoubleClick) pair.bringToFront();
  });
  tray.show();

  if (parser.isSet(playOpt)) player.load(parser.value(playOpt), parser.value(startOpt).toDouble());
  return app.exec();
}
