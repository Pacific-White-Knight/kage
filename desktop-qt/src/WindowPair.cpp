#include "WindowPair.h"

#include "VideoWindow.h"

#include <QCoreApplication>
#include <QGuiApplication>
#include <QQuickWindow>
#include <QScreen>
#include <QSettings>

#include <dwmapi.h>
#include <windowsx.h>

WindowPair::WindowPair(VideoWindow *video, QQuickWindow *ui, QSettings *settings, QObject *parent)
    : QObject(parent), m_video(video), m_ui(ui), m_settings(settings)
{
  qApp->installNativeEventFilter(this);
  connect(qApp, &QCoreApplication::aboutToQuit, this, &WindowPair::geometrySave);
}

WindowPair::~WindowPair()
{
  qApp->removeNativeEventFilter(this);
}

int WindowPair::resizeBorder() const
{
  const UINT dpi = GetDpiForWindow(m_uiHwnd);
  return GetSystemMetricsForDpi(SM_CXSIZEFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
}

// Frameless like Electron: Qt creates a popup (no frame); give it the caption / sizing / min-max
// styles back so Windows animates it, snaps it and lets a maximised window be dragged back down.
// WM_NCCALCSIZE below keeps the frame itself invisible.
void WindowPair::frameStyleApply()
{
  m_uiHwnd = reinterpret_cast<HWND>(m_ui->winId());
  m_videoHwnd = reinterpret_cast<HWND>(m_video->winId());
  LONG_PTR style = GetWindowLongPtrW(m_uiHwnd, GWL_STYLE);
  style = (style & ~WS_POPUP) | WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX;
  SetWindowLongPtrW(m_uiHwnd, GWL_STYLE, style);
  // Windows 11: rounded corners like other windows (ignored on Windows 10).
  const DWORD corners = 2;  // DWMWCP_ROUND
  DwmSetWindowAttribute(m_uiHwnd, 33 /* DWMWA_WINDOW_CORNER_PREFERENCE */, &corners, sizeof(corners));
  SetWindowPos(m_uiHwnd, nullptr, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
  // The video window must never take focus or activation (Qt doesn't set this for tool windows).
  SetWindowLongPtrW(m_videoHwnd, GWL_EXSTYLE, GetWindowLongPtrW(m_videoHwnd, GWL_EXSTYLE) | WS_EX_NOACTIVATE);
}

bool WindowPair::nativeEventFilter(const QByteArray &eventType, void *message, qintptr *result)
{
  Q_UNUSED(eventType);
  auto *msg = static_cast<MSG *>(message);
  if (!m_uiHwnd || msg->hwnd != m_uiHwnd) return false;

  switch (msg->message) {
  case WM_NCCALCSIZE:
    if (msg->wParam) {
      // The whole window is client area (no visible frame). A maximised window with sizing
      // borders hangs past the screen edges, so pull it back to the monitor's work area.
      if (IsZoomed(msg->hwnd) && !m_fullscreen) {
        auto *params = reinterpret_cast<NCCALCSIZE_PARAMS *>(msg->lParam);
        MONITORINFO info = {};
        info.cbSize = sizeof(info);
        if (GetMonitorInfoW(MonitorFromWindow(msg->hwnd, MONITOR_DEFAULTTONEAREST), &info)) params->rgrc[0] = info.rcWork;
      }
      *result = 0;
      return true;
    }
    return false;

  case WM_NCHITTEST: {
    // Resize from the edges (inside the window, like Electron); everything else is the page's.
    if (m_fullscreen || IsZoomed(msg->hwnd)) {
      *result = HTCLIENT;
      return true;
    }
    RECT rect;
    GetWindowRect(msg->hwnd, &rect);
    const int x = GET_X_LPARAM(msg->lParam), y = GET_Y_LPARAM(msg->lParam), b = resizeBorder();
    const bool left = x < rect.left + b, right = x >= rect.right - b, top = y < rect.top + b, bottom = y >= rect.bottom - b;
    if (top && left) *result = HTTOPLEFT;
    else if (top && right) *result = HTTOPRIGHT;
    else if (bottom && left) *result = HTBOTTOMLEFT;
    else if (bottom && right) *result = HTBOTTOMRIGHT;
    else if (left) *result = HTLEFT;
    else if (right) *result = HTRIGHT;
    else if (top) *result = HTTOP;
    else if (bottom) *result = HTBOTTOM;
    else *result = HTCLIENT;
    return true;
  }

  case WM_NCACTIVATE:
    // Don't let Windows paint a classic caption on activation changes.
    *result = DefWindowProcW(msg->hwnd, msg->message, msg->wParam, -1);
    return true;

  case WM_WINDOWPOSCHANGED:
  case WM_SIZE:
    sync();
    return false;  // Qt handles these too

  default:
    return false;
  }
}

// The video window sits exactly over the UI's client area, directly below it in z-order.
void WindowPair::sync()
{
  if (!m_uiHwnd || !m_videoHwnd) return;
  if (IsIconic(m_uiHwnd) || !IsWindowVisible(m_uiHwnd)) {
    ShowWindow(m_videoHwnd, SW_HIDE);
    return;
  }
  RECT client;
  GetClientRect(m_uiHwnd, &client);
  POINT topLeft = {0, 0};
  ClientToScreen(m_uiHwnd, &topLeft);
  SetWindowPos(m_videoHwnd, m_uiHwnd, topLeft.x, topLeft.y, client.right - client.left, client.bottom - client.top,
               SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER);
}

QRect WindowPair::geometryInitial() const
{
  const QRect saved = m_settings->value(QStringLiteral("window/geometry")).toRect();
  for (QScreen *screen : QGuiApplication::screens()) {
    if (saved.isValid() && screen->availableGeometry().intersects(saved)) return saved;
  }
  const QRect area = QGuiApplication::primaryScreen()->availableGeometry();
  QRect rect(0, 0, qMin(1440, area.width()), qMin(900, area.height()));
  rect.moveCenter(area.center());
  return rect;
}

void WindowPair::show(bool fullscreen)
{
  m_ui->setGeometry(geometryInitial());
  frameStyleApply();
  m_video->show();
  if (fullscreen) {
    m_ui->show();
    setFullscreen(true);
  } else if (m_settings->value(QStringLiteral("window/maximized")).toBool()) {
    m_ui->showMaximized();
  } else {
    m_ui->show();
  }
  sync();
  m_ui->requestActivate();
}

// Minimise and maximise/restore go straight to Windows, exactly as the taskbar button and a real
// title bar would; Qt follows from WM_SIZE. (Qt's showMinimized() from fullscreen or maximised
// sometimes came back half-restored: UI window at its normal size, video window still full size.)
void WindowPair::minimize()
{
  if (m_uiHwnd) ShowWindow(m_uiHwnd, SW_MINIMIZE);
}

void WindowPair::toggleMaximize()
{
  if (m_fullscreen || !m_uiHwnd) return;
  ShowWindow(m_uiHwnd, IsZoomed(m_uiHwnd) ? SW_RESTORE : SW_MAXIMIZE);
}

void WindowPair::startMove()
{
  if (m_fullscreen || !m_uiHwnd) return;
  // Exactly what a click on a real title bar does: Windows' move loop, with snapping and
  // drag-down-to-restore when maximised. Posted, so the bridge call returns at once.
  POINT cursor;
  GetCursorPos(&cursor);
  ReleaseCapture();
  PostMessageW(m_uiHwnd, WM_NCLBUTTONDOWN, HTCAPTION, MAKELPARAM(cursor.x, cursor.y));
}

void WindowPair::setFullscreen(bool on)
{
  if (on == m_fullscreen) return;
  m_fullscreen = on;
  if (on) {
    m_wasMaximized = m_ui->windowState() == Qt::WindowMaximized;
    m_ui->showFullScreen();
  } else if (m_wasMaximized) {
    m_ui->showMaximized();
  } else {
    m_ui->showNormal();
  }
  sync();
  emit fullscreenChanged(on);
}

bool WindowPair::isFullscreen() const
{
  return m_fullscreen;
}

void WindowPair::bringToFront()
{
  if (!m_uiHwnd) return;
  if (IsIconic(m_uiHwnd)) ShowWindow(m_uiHwnd, SW_RESTORE);
  else if (!IsWindowVisible(m_uiHwnd)) ShowWindow(m_uiHwnd, SW_SHOW);
  SetForegroundWindow(m_uiHwnd);
  m_ui->requestActivate();
}

void WindowPair::close()
{
  geometrySave();
  QCoreApplication::quit();
}

void WindowPair::geometrySave()
{
  const bool maximized = m_ui->windowState() == Qt::WindowMaximized || (m_fullscreen && m_wasMaximized);
  m_settings->setValue(QStringLiteral("window/maximized"), maximized);
  if (!maximized && !m_fullscreen && m_ui->windowState() == Qt::WindowNoState) {
    m_settings->setValue(QStringLiteral("window/geometry"), m_ui->geometry());
  }
  m_settings->sync();
}
