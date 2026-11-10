#include "VideoWindow.h"

#include <windows.h>

VideoWindow::VideoWindow()
{
  // A helper behind the UI window: no taskbar button (tool window), never takes focus.
  setFlags(Qt::Tool | Qt::FramelessWindowHint | Qt::WindowDoesNotAcceptFocus);
  setTitle(QStringLiteral("Media Ninja"));
}

bool VideoWindow::nativeEvent(const QByteArray &eventType, void *message, qintptr *result)
{
  Q_UNUSED(eventType);
  auto *msg = static_cast<MSG *>(message);
  // Nothing in Qt paints this window; keep it black until mpv's own window covers it.
  if (msg->message == WM_ERASEBKGND) {
    RECT rect;
    GetClientRect(msg->hwnd, &rect);
    FillRect(reinterpret_cast<HDC>(msg->wParam), &rect, static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH)));
    *result = 1;
    return true;
  }
  return false;
}
