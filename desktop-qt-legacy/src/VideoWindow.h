#pragma once

#include <QWindow>

/**
 * The bottom window of the pair: a plain native window that mpv renders into (`--wid`) with its
 * own Direct3D 11 swapchain, so HDR reaches the display. A tool window kept directly behind the
 * UI window (see WindowPair); black when nothing is playing.
 */
class VideoWindow : public QWindow
{
  Q_OBJECT
public:
  VideoWindow();

protected:
  bool nativeEvent(const QByteArray &eventType, void *message, qintptr *result) override;
};
