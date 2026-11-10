#include "Bridge.h"

#include "DisplayMode.h"
#include "MpvPlayer.h"
#include "WindowPair.h"

#include <QClipboard>
#include <QDebug>
#include <QFileDialog>
#include <QFileInfo>
#include <QGuiApplication>
#include <QNetworkCookie>
#include <QRegularExpression>
#include <QSettings>
#include <QUrl>
#include <QWebEngineCookieStore>
#include <QtWebEngineQuick/QQuickWebEngineProfile>

namespace {
// Dolby Digital, Dolby Digital Plus and DTS: what soundbars and receivers decode themselves
// (TrueHD / DTS-HD MA need HDMI to a receiver, so they're left out).
const QString kPassthroughCodecs = QStringLiteral("ac3,eac3,dts");
const QList<double> kSubtitleScales = {0.75, 1.0, 1.25, 1.5};
}

Bridge::Bridge(MpvPlayer *player, DisplayMode *display, QSettings *settings, QObject *parent)
    : QObject(parent), m_player(player), m_display(display), m_settings(settings)
{
  connect(m_player, &MpvPlayer::event, this, &Bridge::playerEvent);
  // The page's player shows the display state (HDR on / SDR display) as it changes.
  connect(m_display, &DisplayMode::changed, this, [this](const QVariantMap &info) { emit playerEvent(QStringLiteral("display"), info); });
  connect(QGuiApplication::clipboard(), &QClipboard::dataChanged, this, &Bridge::clipboardCheck);
}

QVariantMap Bridge::displaySettings() const
{
  m_settings->beginGroup(QStringLiteral("playback"));
  QVariantMap out = {
      {QStringLiteral("autoHdr"), m_settings->value(QStringLiteral("autoHdr"), true).toBool()},
      {QStringLiteral("hdrMetadata"), m_settings->value(QStringLiteral("hdrMetadata"), true).toBool()},
      {QStringLiteral("matchRefresh"), m_settings->value(QStringLiteral("matchRefresh"), true).toBool()},
      {QStringLiteral("passthrough"), m_settings->value(QStringLiteral("passthrough"), false).toBool()},
      {QStringLiteral("subtitleScale"), m_settings->value(QStringLiteral("subtitleScale"), 1.0).toDouble()},
  };
  m_settings->endGroup();
  return out;
}

QVariantMap Bridge::displaySetSettings(const QVariantMap &changes)
{
  m_settings->beginGroup(QStringLiteral("playback"));
  for (const char *key : {"autoHdr", "hdrMetadata", "matchRefresh", "passthrough"}) {
    const QString name = QString::fromLatin1(key);
    if (changes.contains(name)) m_settings->setValue(name, changes.value(name).toBool());
  }
  if (changes.contains(QStringLiteral("subtitleScale"))) {
    const double scale = changes.value(QStringLiteral("subtitleScale")).toDouble();
    if (kSubtitleScales.contains(scale)) m_settings->setValue(QStringLiteral("subtitleScale"), scale);
  }
  m_settings->endGroup();
  m_settings->sync();
  settingsApply();
  return displaySettings();
}

void Bridge::settingsApply()
{
  const QVariantMap s = displaySettings();
  m_display->setAutoHdr(s.value(QStringLiteral("autoHdr")).toBool());
  m_display->setMatchRefresh(s.value(QStringLiteral("matchRefresh")).toBool());
  // On: the file's HDR10 metadata goes to the display, which tone-maps. Off: mpv tone-maps.
  m_player->setProperty(QStringLiteral("target-colorspace-hint"), s.value(QStringLiteral("hdrMetadata")).toBool());
  m_player->setProperty(QStringLiteral("audio-spdif"), s.value(QStringLiteral("passthrough")).toBool() ? kPassthroughCodecs : QString());
  m_player->setProperty(QStringLiteral("sub-scale"), s.value(QStringLiteral("subtitleScale")).toDouble());
  qInfo().noquote() << "playback settings" << s;
}

QStringList Bridge::graphicsModes()
{
  return {QStringLiteral("standard"), QStringLiteral("opengl"), QStringLiteral("vulkan")};
}

void Bridge::setGraphicsActive(const QString &mode, bool reverted, bool unlimitedFps)
{
  m_graphicsActive = mode;
  m_graphicsReverted = reverted;
  m_unlimitedFpsActive = unlimitedFps;
}

QVariantMap Bridge::graphicsSettings() const
{
  return {
      {QStringLiteral("mode"), m_settings->value(QStringLiteral("graphics/mode"), QStringLiteral("standard")).toString()},
      {QStringLiteral("active"), m_graphicsActive},
      {QStringLiteral("reverted"), m_graphicsReverted},
      {QStringLiteral("unlimitedFps"), m_settings->value(QStringLiteral("graphics/unlimitedFps"), true).toBool()},
      {QStringLiteral("unlimitedFpsActive"), m_unlimitedFpsActive},
  };
}

QVariantMap Bridge::graphicsSetMode(const QString &mode)
{
  if (graphicsModes().contains(mode)) {
    m_settings->setValue(QStringLiteral("graphics/mode"), mode);
    m_settings->sync();
    qInfo().noquote() << "graphics mode saved:" << mode << "(after restart)";
  }
  return graphicsSettings();
}

QVariantMap Bridge::graphicsSetUnlimitedFps(bool on)
{
  m_settings->setValue(QStringLiteral("graphics/unlimitedFps"), on);
  m_settings->sync();
  qInfo().noquote() << "unlimited frame rate saved:" << on << "(after restart)";
  return graphicsSettings();
}

void Bridge::appRestart() { emit restartRequested(); }

void Bridge::setPair(WindowPair *pair)
{
  m_pair = pair;
  connect(pair, &WindowPair::fullscreenChanged, this, &Bridge::fullscreenChanged);
}

void Bridge::setProfile(QQuickWebEngineProfile *profile)
{
  QWebEngineCookieStore *store = profile->cookieStore();
  const auto key = [](const QNetworkCookie &c) {
    return QStringLiteral("%1|%2|%3").arg(c.domain(), c.path(), QString::fromUtf8(c.name()));
  };
  connect(store, &QWebEngineCookieStore::cookieAdded, this, [this, key](const QNetworkCookie &c) {
    m_cookies.insert(key(c), {c.domain(), QString::fromUtf8(c.name() + '=' + c.value())});
  });
  connect(store, &QWebEngineCookieStore::cookieRemoved, this, [this, key](const QNetworkCookie &c) { m_cookies.remove(key(c)); });
  store->loadAllCookies();
}

QString Bridge::cookieHeaderFor(const QUrl &url) const
{
  const QString host = url.host();
  QStringList pairs;
  for (const auto &[domain, pair] : m_cookies) {
    const QString d = domain.startsWith(QLatin1Char('.')) ? domain.mid(1) : domain;
    if (d.isEmpty() || host == d || host.endsWith(QLatin1Char('.') + d)) pairs << pair;
  }
  return pairs.join(QStringLiteral("; "));
}

void Bridge::windowMinimize() { if (m_pair) m_pair->minimize(); }
void Bridge::windowMaximize() { if (m_pair) m_pair->toggleMaximize(); }
void Bridge::windowClose() { if (m_pair) m_pair->close(); }
void Bridge::windowStartMove() { if (m_pair) m_pair->startMove(); }
void Bridge::windowSetFullscreen(bool on) { if (m_pair) m_pair->setFullscreen(on); }
bool Bridge::windowIsFullscreen() const { return m_pair && m_pair->isFullscreen(); }

QString Bridge::pickFolder()
{
  return QFileDialog::getExistingDirectory(nullptr, QString(), QString(), QFileDialog::ShowDirsOnly);
}

void Bridge::playerLoad(const QVariantMap &opts)
{
  const QString path = opts.value(QStringLiteral("path")).toString();
  const QString url = opts.value(QStringLiteral("url")).toString();
  const double start = opts.value(QStringLiteral("startSeconds")).toDouble();
  // Local path first: the library is on this machine's drives, and mpv seeks best on files.
  // MN_QT_FORCE_STREAM=1 streams anyway (tests the other-PC path on the server's own PC).
  if (!path.isEmpty() && QFileInfo::exists(path) && !qEnvironmentVariableIsSet("MN_QT_FORCE_STREAM")) {
    qInfo().noquote() << "play file" << path << "from" << start;
    m_player->load(path, start);
    return;
  }
  if (url.isEmpty()) {
    emit playerEvent(QStringLiteral("error"), QStringLiteral("File not found on this computer"));
    return;
  }
  // Server on another machine: stream it, logged in with the web profile's cookies.
  const QString cookies = cookieHeaderFor(QUrl(url));
  qInfo().noquote() << "play stream" << url << "from" << start << (cookies.isEmpty() ? "(no cookies)" : "");
  m_player->load(url, start, cookies.isEmpty() ? QStringList() : QStringList{QStringLiteral("Cookie: ") + cookies});
}

void Bridge::playerPlay() { m_player->setProperty(QStringLiteral("pause"), false); }
void Bridge::playerPause() { m_player->setProperty(QStringLiteral("pause"), true); }
void Bridge::playerSeek(double seconds)
{
  m_player->command({QStringLiteral("seek"), QString::number(seconds, 'f', 3), QStringLiteral("absolute")});
}
void Bridge::playerStop()
{
  m_player->command({QStringLiteral("stop")});
  m_display->restoreAll();
}
void Bridge::playerSetVolume(double volume) { m_player->setProperty(QStringLiteral("volume"), qBound(0.0, volume, 100.0)); }
void Bridge::playerSetMuted(bool muted) { m_player->setProperty(QStringLiteral("mute"), muted); }
void Bridge::playerSetSpeed(double speed) { m_player->setProperty(QStringLiteral("speed"), qBound(0.25, speed, 4.0)); }
void Bridge::playerSetAudioTrack(int id) { m_player->setProperty(QStringLiteral("aid"), id); }
void Bridge::playerSetSubtitleTrack(int id)
{
  m_player->setProperty(QStringLiteral("sid"), id < 0 ? QStringLiteral("no") : QString::number(id));
}

QVariantMap Bridge::playerState() const
{
  QVariantMap state = m_player->state();
  // Exact values, not the throttled last event.
  state.insert(QStringLiteral("time"), m_player->property(QStringLiteral("time-pos")));
  state.insert(QStringLiteral("duration"), m_player->property(QStringLiteral("duration")));
  return state;
}

QVariantMap Bridge::displayInfo() const
{
  return m_display->info();
}

bool Bridge::displaySetHdr(bool on)
{
  return m_display->hdrSet(on);
}

void Bridge::displayRestoreHdr()
{
  m_display->restoreAll();
}

QVariantMap Bridge::debugInfo() const
{
  QVariantMap info;
  for (const char *name : {"video-params", "video-out-params", "hwdec-current", "current-vo", "gpu-context",
                           "frame-drop-count", "vo-delayed-frame-count", "display-fps", "estimated-vf-fps",
                           "audio-codec-name", "audio-params", "video-codec", "file-format", "path"}) {
    info.insert(QString::fromLatin1(name), m_player->property(QString::fromLatin1(name)));
  }
  return info;
}

void Bridge::clipboardCheck()
{
  // Same rule as Electron's main process: file-host links, de-duplicated, trailing punctuation dropped.
  static const QRegularExpression hostFile(
      QStringLiteral(R"(https?://(?:www\.)?(?:rapidgator\.net|rg\.to)/file/[a-zA-Z0-9]+)"),
      QRegularExpression::CaseInsensitiveOption);
  const QString text = QGuiApplication::clipboard()->text();
  if (text == m_clipboardLast) return;
  m_clipboardLast = text;
  QStringList urls;
  auto it = hostFile.globalMatch(text);
  while (it.hasNext()) {
    QString url = it.next().captured(0);
    url.remove(QRegularExpression(QStringLiteral("[.,;:!?)]+$")));
    if (!urls.contains(url)) urls << url;
  }
  if (!urls.isEmpty()) emit clipboardUrls(urls);
}
