#include "WindowPair.h"

#include "VideoWindow.h"

#include <QCoreApplication>
#include <QGuiApplication>
#include <QQuickWindow>
#include <QScreen>
#include <QSettings>
#include <QTimer>

#include <dwmapi.h>
#include <windowsx.h>

WindowPair::WindowPair(VideoWindow *video, QQuickWindow *ui, QSettings *settings, QObject *parent)
    : QObject(parent), m_video(video), m_ui(ui), m_settings(settings)
{
  qApp->installNativeEventFilter(this);
  connect(qApp, &QCoreApplication::aboutToQuit, this, &WindowPair::geometrySave);
  m_wipeTimer = new QTimer(this);
  m_wipeTimer->setSingleShot(true);
  m_wipeTimer->setInterval(120);
  connect(m_wipeTimer, &QTimer::timeout, this, [this] {
    backgroundWipe();
    QTimer::singleShot(600, this, &WindowPair::backgroundWipe);  // after a late snap animation
  });
}

// The UI window is layered with an alpha swapchain on top (Qt). Underneath, Windows keeps the
// window's ordinary GDI surface, and because DWM draws no frame for layered windows, Windows
// paints an old-style frame and title bar into it (with WS_CAPTION / WS_THICKFRAME, which snap
// and the min/max animations need). Normally those pixels have zero alpha and don't show, but a
// snap, maximise or fullscreen switch copies them in visibly: a grey "Media Ninja" title bar and
// light blue frame edges, often where the window was before, showing wherever the page is
// see-through (the player) and staying until a restart (worse on the RTX 4090). Nothing else
// ever draws that surface, so fill it with black after each change: GDI writes zero alpha, so
// it's transparent again. Swallowing WM_NCPAINT, turning off DWM transitions, SWP_NOCOPYBITS and
// dropping WS_EX_LAYERED were all tried and didn't stop it.
void WindowPair::backgroundWipe()
{
  if (!m_uiHwnd || IsIconic(m_uiHwnd)) return;
  RECT rect;
  GetWindowRect(m_uiHwnd, &rect);
  OffsetRect(&rect, -rect.left, -rect.top);
  HDC dc = GetWindowDC(m_uiHwnd);
  if (!dc) return;
  FillRect(dc, &rect, static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH)));
  ReleaseDC(m_uiHwnd, dc);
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
      auto *params = reinterpret_cast<NCCALCSIZE_PARAMS *>(msg->lParam);
      if (IsZoomed(msg->hwnd) && !m_fullscreen) {
        MONITORINFO info = {};
        info.cbSize = sizeof(info);
        if (GetMonitorInfoW(MonitorFromWindow(msg->hwnd, MONITOR_DEFAULTTONEAREST), &info)) params->rgrc[0] = info.rcWork;
      } else if (m_fullscreen && m_fullscreenInset) {
        // OpenGL mode: an OpenGL surface that exactly covers the monitor gets presented straight
        // to the screen by the driver (NVIDIA), past the compositor, so the page's see-through
        // areas turn black and hide the video (RTX 4090: black fullscreen video, controls still
        // showing). One pixel short of the screen keeps it composited; Qt's own workaround for
        // fullscreen OpenGL windows (setHasBorderInFullScreen) does the same with a border.
        params->rgrc[0].bottom -= 1;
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
    // Don't let Windows paint a classic caption on activation changes. It still does on
    // deactivation (the inactive title bar showed in the player after clicking another app), so
    // wipe it straight after, and once more when things have settled.
    *result = DefWindowProcW(msg->hwnd, msg->message, msg->wParam, -1);
    backgroundWipe();
    if (m_wipeTimer) m_wipeTimer->start();
    return true;

  case WM_NCPAINT:
  case 0x00AE:  // WM_NCUAHDRAWCAPTION (undocumented; Chromium handles it the same way)
  case 0x00AF:  // WM_NCUAHDRAWFRAME
    // The UI window is layered (per-pixel transparent), and DWM doesn't draw frames for layered
    // windows, so Windows falls back to painting a classic grey frame and caption buttons. The
    // window never shows a frame: paint nothing. (Windows still paints it in other ways, so see
    // backgroundWipe too.)
    *result = 0;
    return true;

  case WM_WINDOWPOSCHANGED:
    // Moved, resized, snapped, maximised, fullscreen: clear what Windows painted underneath once
    // it has settled (see backgroundWipe).
    if (m_wipeTimer) m_wipeTimer->start();
    [[fallthrough]];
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
  // Windows 11 keeps the rounded corners and the 1 px outline asked for in frameStyleApply on a
  // fullscreen window too: square and no outline while fullscreen.
  const DWORD corners = on ? 1 /* DWMWCP_DONOTROUND */ : 2 /* DWMWCP_ROUND */;
  DwmSetWindowAttribute(m_uiHwnd, 33 /* DWMWA_WINDOW_CORNER_PREFERENCE */, &corners, sizeof(corners));
  const COLORREF border = on ? 0xFFFFFFFE /* DWMWA_COLOR_NONE */ : 0xFFFFFFFF /* DWMWA_COLOR_DEFAULT */;
  DwmSetWindowAttribute(m_uiHwnd, 34 /* DWMWA_BORDER_COLOR */, &border, sizeof(border));
  if (on) {
    m_wasMaximized = m_ui->windowState() == Qt::WindowMaximized;
    m_ui->showFullScreen();
  } else if (m_wasMaximized) {
    m_ui->showMaximized();
  } else {
    m_ui->showNormal();
  }
  sync();
  if (!on) {
    // Qt puts the caption / sizing styles back when leaving fullscreen. Once it has settled, have
    // Windows recalculate the frame again (WM_NCCALCSIZE: no frame), so no leftover frame area
    // can remain around the page.
    QTimer::singleShot(0, this, [this] {
      if (!m_uiHwnd || m_fullscreen) return;
      SetWindowPos(m_uiHwnd, nullptr, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
      sync();
    });
  }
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
