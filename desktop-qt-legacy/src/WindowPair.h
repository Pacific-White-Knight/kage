#pragma once

#include <QAbstractNativeEventFilter>
#include <QObject>
#include <QRect>

#include <windows.h>

class QQuickWindow;
class QSettings;
class QTimer;
class VideoWindow;

/**
 * The UI window is the app's real window (taskbar button, focus, Windows' own move / resize /
 * snap / maximise animations), frameless the way Electron is: it keeps its caption and sizing
 * styles and only drops the visible frame (WM_NCCALCSIZE). The video window is a helper kept
 * exactly behind it (same rect, directly below it in z-order), hidden while it's minimised.
 */
class WindowPair : public QObject, public QAbstractNativeEventFilter
{
  Q_OBJECT
public:
  WindowPair(VideoWindow *video, QQuickWindow *ui, QSettings *settings, QObject *parent = nullptr);
  ~WindowPair() override;

  void show(bool fullscreen);
  void minimize();
  void toggleMaximize();
  /** Hands the drag to Windows' own move loop (snap, drag-down-to-restore from maximised). */
  void startMove();
  void setFullscreen(bool on);
  bool isFullscreen() const;
  /** Fullscreen keeps the UI's drawing area 1 px short of the screen (OpenGL; see the .cpp). */
  void setFullscreenInset(bool on) { m_fullscreenInset = on; }
  void close();
  /** Restore if minimised and bring to the front (second launch, tray icon). */
  void bringToFront();

  QQuickWindow *ui() const { return m_ui; }
  VideoWindow *video() const { return m_video; }

  bool nativeEventFilter(const QByteArray &eventType, void *message, qintptr *result) override;

signals:
  void fullscreenChanged(bool on);

private:
  void frameStyleApply();
  void backgroundWipe();
  void sync();
  void geometrySave();
  QRect geometryInitial() const;
  int resizeBorder() const;

  VideoWindow *m_video;
  QQuickWindow *m_ui;
  QSettings *m_settings;
  HWND m_uiHwnd = nullptr;
  HWND m_videoHwnd = nullptr;
  bool m_fullscreen = false;
  bool m_wasMaximized = false;
  bool m_fullscreenInset = false;
  QTimer *m_wipeTimer = nullptr;
};
