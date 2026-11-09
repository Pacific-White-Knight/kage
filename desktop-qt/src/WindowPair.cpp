#include "WindowPair.h"

#include "VideoWindow.h"

#include <QCoreApplication>
#include <QGuiApplication>
#include <QQuickWindow>
#include <QScreen>
#include <QSettings>

#include <windows.h>

WindowPair::WindowPair(VideoWindow *video, QQuickWindow *ui, QSettings *settings, QObject *parent)
    : QObject(parent), m_video(video), m_ui(ui), m_settings(settings)
{
  // Owned window: always above its owner, hidden with it when minimised, not in the taskbar.
  m_ui->setTransientParent(m_video);

  connect(m_ui, &QWindow::xChanged, this, &WindowPair::sync);
  connect(m_ui, &QWindow::yChanged, this, &WindowPair::sync);
  connect(m_ui, &QWindow::widthChanged, this, &WindowPair::sync);
  connect(m_ui, &QWindow::heightChanged, this, &WindowPair::sync);
  connect(m_ui, &QWindow::windowStateChanged, this, [this](Qt::WindowState state) {
    if (state == Qt::WindowMinimized) m_video->showMinimized();
    sync();
  });
  // Restoring from the taskbar activates the owner; give the keyboard back to the web UI.
  connect(m_video, &QWindow::activeChanged, this, [this] {
    if (m_video->isActive() && m_ui->isVisible()) m_ui->requestActivate();
  });
  connect(m_video, &QWindow::windowStateChanged, this, [this](Qt::WindowState state) {
    if (state != Qt::WindowMinimized && m_ui->windowState() == Qt::WindowMinimized) {
      m_ui->setWindowState(m_wasMaximized ? Qt::WindowMaximized : Qt::WindowNoState);
      m_ui->requestActivate();
    }
  });
  connect(qApp, &QCoreApplication::aboutToQuit, this, &WindowPair::geometrySave);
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
  const QRect rect = geometryInitial();
  m_video->setGeometry(rect);
  m_ui->setGeometry(rect);
  m_video->show();
  if (fullscreen) {
    m_ui->show();
    setFullscreen(true);
  } else if (m_settings->value(QStringLiteral("window/maximized")).toBool()) {
    m_ui->showMaximized();
  } else {
    m_ui->show();
  }
  m_ui->requestActivate();
}

void WindowPair::sync()
{
  if (m_ui->windowState() == Qt::WindowMinimized) return;
  // Copy the UI window's physical pixel rect: going through Qt's device-independent geometry
  // rounds differently for the two windows at 150% scaling (1px gaps).
  RECT rect;
  if (!GetWindowRect(reinterpret_cast<HWND>(m_ui->winId()), &rect)) return;
  SetWindowPos(reinterpret_cast<HWND>(m_video->winId()), nullptr, rect.left, rect.top, rect.right - rect.left,
               rect.bottom - rect.top, SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
}

void WindowPair::minimize()
{
  m_wasMaximized = m_ui->windowState() == Qt::WindowMaximized;
  m_video->showMinimized();
  m_ui->showMinimized();
}

void WindowPair::toggleMaximize()
{
  if (m_fullscreen) return;
  if (m_ui->windowState() == Qt::WindowMaximized) m_ui->showNormal();
  else m_ui->showMaximized();
}

void WindowPair::startMove()
{
  if (m_fullscreen || m_ui->windowState() == Qt::WindowMaximized) return;
  m_ui->startSystemMove();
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
