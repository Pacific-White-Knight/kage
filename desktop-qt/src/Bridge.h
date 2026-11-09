#pragma once

#include <QHash>
#include <QObject>
#include <QStringList>
#include <QVariantMap>

#include <utility>

#include "HdrSwitch.h"

class MpvPlayer;
class QNetworkCookie;
class QQuickWebEngineProfile;
class WindowPair;

/**
 * The object behind `window.mediaNinja` (see resources/js/bridge-shim.js), exposed to the page over
 * QWebChannel as "bridge". Public slots are callable from JS; return values arrive in the JS callback.
 */
class Bridge : public QObject
{
  Q_OBJECT
public:
  explicit Bridge(MpvPlayer *player, QObject *parent = nullptr);
  void setPair(WindowPair *pair);
  /** Follows the web profile's cookies, so mpv can stream from the server as the logged-in user. */
  void setProfile(QQuickWebEngineProfile *profile);
  /** Puts every display's HDR back the way it was before we changed it. */
  void hdrRestore();

public slots:
  void windowMinimize();
  void windowMaximize();
  void windowClose();
  void windowStartMove();
  void windowSetFullscreen(bool on);
  bool windowIsFullscreen() const;

  QString pickFolder();

  /** opts: { path?: string, url?: string, startSeconds?: number } */
  void playerLoad(const QVariantMap &opts);
  void playerPlay();
  void playerPause();
  void playerSeek(double seconds);
  void playerStop();
  void playerSetVolume(double volume);
  void playerSetMuted(bool muted);
  void playerSetSpeed(double speed);
  void playerSetAudioTrack(int id);
  /** -1 turns subtitles off. */
  void playerSetSubtitleTrack(int id);
  /** Current time, duration, paused, tracks, video, ... (the latest of each player event). */
  QVariantMap playerState() const;

  QVariantMap displayInfo() const;
  bool displaySetHdr(bool on);
  /** Put HDR back the way it was before the app switched it (leaving the player). */
  void displayRestoreHdr();
  QVariantMap debugInfo() const;

signals:
  void playerEvent(const QString &name, const QVariant &value);
  void clipboardUrls(const QStringList &urls);
  void fullscreenChanged(bool on);

private:
  void clipboardCheck();
  HdrDisplay displayCurrent(bool *ok) const;
  QString cookieHeaderFor(const QUrl &url) const;

  MpvPlayer *m_player;
  WindowPair *m_pair = nullptr;
  QString m_clipboardLast;
  // "domain|path|name" -> cookie, mirrored from the web profile (includes httpOnly ones).
  QHash<QString, QPair<QString, QString>> m_cookies;  // key -> (domain, "name=value")
  // gdiName -> HDR state before we first switched it.
  QHash<QString, std::pair<HdrDisplay, bool>> m_hdrOriginal;
};
