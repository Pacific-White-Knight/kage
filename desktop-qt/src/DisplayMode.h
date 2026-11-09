#pragma once

#include <QHash>
#include <QObject>
#include <QString>
#include <QVariantMap>

#include <utility>

#include "HdrSwitch.h"

class MpvPlayer;

/**
 * Plex-style display switching while the native player plays: Windows HDR on for HDR video
 * (PQ / HLG, as mpv reports it), and the refresh rate matched to the video's frame rate
 * (e.g. 23.976 fps -> 119.88 Hz) when the display offers an exact multiple. Everything is put
 * back when playback stops and when the app quits. Mode changes are temporary (CDS_FULLSCREEN),
 * never written to Windows' saved settings.
 */
class DisplayMode : public QObject
{
  Q_OBJECT
public:
  explicit DisplayMode(MpvPlayer *player, QObject *parent = nullptr);

  void setWindow(HWND window) { m_window = window; }
  void setAutoHdr(bool on) { m_autoHdr = on; }
  void setMatchRefresh(bool on) { m_matchRefresh = on; }

  /** Manual switch (Phase 0 test page). Remembers the original state for restoreAll(). */
  bool hdrSet(bool on);
  void restoreAll();
  QVariantMap info() const;

signals:
  /** After every switch / restore: info() (hdrOn, hdrSupported, refreshHz, refreshSwitched, ...). */
  void changed(const QVariantMap &info);

private:
  void onPlayerEvent(const QString &name, const QVariant &value);
  void refreshMatch(double fps);
  void refreshRestore();
  void hdrRestore();
  HdrDisplay displayCurrent(bool *ok) const;

  MpvPlayer *m_player;
  HWND m_window = nullptr;
  bool m_autoHdr = true;
  bool m_matchRefresh = true;
  // Decided for the current file. Separate: mpv reports size and frame rate first, and the
  // colour transfer (gamma: pq / hlg) only a moment later, in a second video-params update.
  bool m_refreshDone = false;
  bool m_hdrDone = false;
  // gdiName -> (display, HDR was on) before we first switched it.
  QHash<QString, std::pair<HdrDisplay, bool>> m_hdrOriginal;
  // gdiName -> HDR state we last set (Windows may still report the old one for a moment).
  QHash<QString, bool> m_hdrRequested;
  QString m_modeDevice;  // display whose refresh rate we changed, empty if none
};
