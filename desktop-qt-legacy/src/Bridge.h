#pragma once

#include <QHash>
#include <QObject>
#include <QPair>
#include <QStringList>
#include <QVariantMap>

class DisplayMode;
class MpvPlayer;
class QQuickWebEngineProfile;
class QSettings;
class QUrl;
class WindowPair;

/**
 * The object behind `window.mediaNinja` (see resources/js/bridge-shim.js), exposed to the page over
 * QWebChannel as "bridge". Public slots are callable from JS; return values arrive in the JS callback.
 */
class Bridge : public QObject
{
  Q_OBJECT
public:
  Bridge(MpvPlayer *player, DisplayMode *display, QSettings *settings, QObject *parent = nullptr);
  void setPair(WindowPair *pair);
  /** Follows the web profile's cookies, so mpv can stream from the server as the logged-in user. */
  void setProfile(QQuickWebEngineProfile *profile);
  /** Applies the saved playback settings to mpv and the display switching (at startup). */
  void settingsApply();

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
  /** Stops playback and puts the display's HDR / refresh rate back. */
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
  /** Manual HDR switch (Phase 0 test page); the player switches by itself (DisplayMode). */
  bool displaySetHdr(bool on);
  void displayRestoreHdr();
  /**
   * Desktop playback settings (Settings > Playback), kept in qt.ini:
   * autoHdr, hdrMetadata, matchRefresh, passthrough (bool), subtitleScale (number).
   */
  QVariantMap displaySettings() const;
  /** Saves the given keys, applies them, and returns all settings. */
  QVariantMap displaySetSettings(const QVariantMap &changes);
  QVariantMap debugInfo() const;

  /**
   * How the app draws its window (Settings > Playback > Graphics), kept in qt.ini [graphics]:
   * { mode: saved mode, active: mode this run started with, reverted: last mode failed to start }.
   * Modes: see graphicsModes(). A new mode takes effect after appRestart().
   */
  QVariantMap graphicsSettings() const;
  QVariantMap graphicsSetMode(const QString &mode);
  /** Lifts the web view's 60 fps cap (on by default); after appRestart(). */
  QVariantMap graphicsSetUnlimitedFps(bool on);
  /** Starts a new copy of the app and quits this one. */
  void appRestart();

public:
  static QStringList graphicsModes();
  void setGraphicsActive(const QString &mode, bool reverted, bool unlimitedFps);

signals:
  void restartRequested();
  void playerEvent(const QString &name, const QVariant &value);
  void clipboardUrls(const QStringList &urls);
  void fullscreenChanged(bool on);

private:
  void clipboardCheck();
  QString cookieHeaderFor(const QUrl &url) const;

  MpvPlayer *m_player;
  DisplayMode *m_display;
  QSettings *m_settings;
  WindowPair *m_pair = nullptr;
  QString m_graphicsActive = QStringLiteral("standard");
  bool m_graphicsReverted = false;
  bool m_unlimitedFpsActive = false;
  QString m_clipboardLast;
  // "domain|path|name" -> cookie, mirrored from the web profile (includes httpOnly ones).
  QHash<QString, QPair<QString, QString>> m_cookies;  // key -> (domain, "name=value")
};
