// Media Ninja — Qt + libmpv desktop shell (see desktop-qt/PLAN.md).
//
//   media-ninja-qt.exe                       the app, UI from the server (default http://127.0.0.1:18470)
//   media-ninja-qt.exe --play <file>         Phase 0 test: play a file under the overlay test page
//   media-ninja-qt.exe --hdr-info            list displays and their HDR state, then exit
//   media-ninja-qt.exe --hdr on|off          switch "Use HDR" on the primary display, then exit
//   --ui <url>  --overlay  --fullscreen  --mpv name=value (repeatable)

#include "AppLog.h"
#include "Bridge.h"
#include "HdrSwitch.h"
#include "MpvPlayer.h"
#include "VideoWindow.h"
#include "WindowPair.h"

#include <QApplication>
#include <QCommandLineParser>
#include <QDir>
#include <QFile>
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

namespace {

QString dataDir()
{
  // Same root as the server (%APPDATA%\media-ninja), in its own folder.
  return QDir(qEnvironmentVariable("APPDATA")).filePath(QStringLiteral("media-ninja/qt"));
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

int main(int argc, char *argv[])
{
  AppLog::consoleAttach();
  QCoreApplication::setOrganizationName(QStringLiteral("media-ninja"));
  QCoreApplication::setApplicationName(QStringLiteral("media-ninja-qt"));
  // DevTools protocol for the web UI (same idea as Electron's 9222), loopback only.
  if (!qEnvironmentVariableIsSet("QTWEBENGINE_REMOTE_DEBUGGING")) qputenv("QTWEBENGINE_REMOTE_DEBUGGING", "127.0.0.1:9223");

  // The UI window is per-pixel transparent so mpv's video shows through the player page. This
  // makes Qt composite its D3D11 swapchain through DirectComposition (no redirection surface)
  // instead of the legacy layered-window path, which copies every frame through GDI.
  if (!qEnvironmentVariableIsSet("QT_QPA_DISABLE_REDIRECTION_SURFACE")) qputenv("QT_QPA_DISABLE_REDIRECTION_SURFACE", "1");
  QtWebEngineQuick::initialize();
  QQuickWindow::setDefaultAlphaBuffer(true);
  QApplication app(argc, argv);
  AppLog::install(dataDir());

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
  QCommandLineOption childOpt(QStringLiteral("child-video"), QStringLiteral("Experiment: mpv as a child window of the UI window."));
  parser.addOptions({uiOpt, playOpt, startOpt, overlayOpt, fullOpt, mpvOpt, hdrInfoOpt, hdrOpt, childOpt});
  parser.process(app);

  if (parser.isSet(hdrInfoOpt)) return hdrCommand(QStringLiteral("info"));
  if (parser.isSet(hdrOpt)) return hdrCommand(parser.value(hdrOpt).toLower());

  QSettings settings(QDir(dataDir()).filePath(QStringLiteral("qt.ini")), QSettings::IniFormat);

  VideoWindow video;
  video.create();
  MpvPlayer player;
  if (!player.start(video.winId(), parser.values(mpvOpt))) return 1;

  Bridge bridge(&player);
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

  // EXPERIMENT (--child-video): one top-level window. mpv's window becomes a *child* of the UI
  // window instead of a separate owner window underneath. Question: does Qt's DirectComposition
  // content (the web UI) draw above a child HWND? Shown topmost so it can be screenshotted.
  if (parser.isSet(childOpt)) {
    ui->setGeometry(240, 200, 1280, 760);
    ui->show();
    const HWND uiHwnd = reinterpret_cast<HWND>(ui->winId());
    const HWND videoHwnd = reinterpret_cast<HWND>(video.winId());
    SetWindowLongPtrW(videoHwnd, GWL_STYLE, WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS);
    SetWindowLongPtrW(videoHwnd, GWL_EXSTYLE, 0);
    SetParent(videoHwnd, uiHwnd);
    const auto fit = [uiHwnd, videoHwnd] {
      RECT rc;
      GetClientRect(uiHwnd, &rc);
      SetWindowPos(videoHwnd, HWND_BOTTOM, 0, 0, rc.right, rc.bottom, SWP_NOACTIVATE | SWP_SHOWWINDOW);
    };
    fit();
    QObject::connect(ui, &QWindow::widthChanged, ui, fit);
    QObject::connect(ui, &QWindow::heightChanged, ui, fit);
    SetWindowPos(uiHwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    qInfo() << "child-video experiment: ui" << uiHwnd << "video child" << videoHwnd;
    if (parser.isSet(playOpt)) player.load(parser.value(playOpt), parser.value(startOpt).toDouble());
    return app.exec();
  }

  WindowPair pair(&video, ui, &settings);
  bridge.setPair(&pair);
  QObject::connect(&app, &QCoreApplication::aboutToQuit, &bridge, &Bridge::hdrRestore);
  pair.show(parser.isSet(fullOpt));

  if (parser.isSet(playOpt)) player.load(parser.value(playOpt), parser.value(startOpt).toDouble());
  return app.exec();
}
