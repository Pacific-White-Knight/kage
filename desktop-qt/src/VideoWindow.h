#pragma once

#include <QWindow>

/**
 * The bottom window of the pair: a plain native window that mpv renders into (`--wid`) with its
 * own Direct3D 11 swapchain, so HDR reaches the display. It owns the UI window, is the one in the
 * taskbar, and is black when nothing is playing.
 */
class VideoWindow : public QWindow
{
  Q_OBJECT
public:
  VideoWindow();

protected:
  bool nativeEvent(const QByteArray &eventType, void *message, qintptr *result) override;
};
