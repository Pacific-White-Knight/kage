#include "DisplayMode.h"

#include "MpvPlayer.h"

#include <QDebug>
#include <QSet>

#include <cmath>

namespace {

// DEVMODE refresh rates are whole numbers; NTSC rates are reported rounded down
// (23 = 23.976, 59 = 59.94, 119 = 119.88 ...).
double actualHz(DWORD frequency)
{
  static const QSet<DWORD> ntsc = {23, 29, 47, 59, 71, 95, 119, 143, 239};
  return ntsc.contains(frequency) ? (frequency + 1) * 1000.0 / 1001.0 : double(frequency);
}

// A refresh rate shows every frame for the same number of refreshes.
bool isMultiple(double hz, double fps)
{
  if (fps < 1 || hz < fps - 0.01) return false;
  const double k = std::round(hz / fps);
  return k >= 1 && std::abs(hz / k - fps) < 0.0025;
}

QString monitorDevice(HWND window)
{
  MONITORINFOEXW info = {};
  info.cbSize = sizeof(info);
  if (!GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &info)) return {};
  return QString::fromWCharArray(info.szDevice);
}

} // namespace

DisplayMode::DisplayMode(MpvPlayer *player, QObject *parent) : QObject(parent), m_player(player)
{
  connect(m_player, &MpvPlayer::event, this, &DisplayMode::onPlayerEvent);
}

void DisplayMode::onPlayerEvent(const QString &name, const QVariant &value)
{
  if (name == QLatin1String("loaded")) {
    m_refreshDone = false;
    m_hdrDone = false;
    return;
  }
  if (name != QLatin1String("video")) return;
  const QVariantMap params = value.toMap();
  if (params.isEmpty()) return;

  // Refresh rate first (a mode change can reset the display's HDR state), as soon as the frame
  // rate is known.
  if (!m_refreshDone) {
    double fps = m_player->property(QStringLiteral("container-fps")).toDouble();
    if (fps <= 0) fps = m_player->property(QStringLiteral("estimated-vf-fps")).toDouble();
    if (fps > 0) {
      m_refreshDone = true;
      qInfo().noquote() << QStringLiteral("video %1x%2 %3 fps").arg(params.value(QStringLiteral("w")).toInt())
                               .arg(params.value(QStringLiteral("h")).toInt()).arg(fps, 0, 'f', 3);
      if (m_matchRefresh) refreshMatch(fps);
      else refreshRestore();
      emit changed(info());
    }
  }

  // HDR once mpv knows the transfer function: pq (HDR10 / Dolby Vision) or hlg.
  const QString gamma = params.value(QStringLiteral("gamma")).toString();
  if (!m_hdrDone && !gamma.isEmpty()) {
    m_hdrDone = true;
    const bool hdr = gamma == QLatin1String("pq") || gamma == QLatin1String("hlg");
    qInfo().noquote() << "video transfer" << gamma << (hdr ? "(HDR)" : "(SDR)");
    if (m_autoHdr && hdr) hdrSet(true);
    else hdrRestore();  // an SDR file after an HDR one: back to how it was
    emit changed(info());
  }
}

void DisplayMode::refreshMatch(double fps)
{
  if (!m_window) return;
  const QString device = monitorDevice(m_window);
  if (device.isEmpty()) return;
  const std::wstring name = device.toStdWString();

  // Compare against the user's own mode, not one we set for the previous file.
  DEVMODEW saved = {};
  saved.dmSize = sizeof(saved);
  if (!EnumDisplaySettingsW(name.c_str(), ENUM_REGISTRY_SETTINGS, &saved)) return;
  DEVMODEW current = {};
  current.dmSize = sizeof(current);
  EnumDisplaySettingsW(name.c_str(), ENUM_CURRENT_SETTINGS, &current);

  if (isMultiple(actualHz(saved.dmDisplayFrequency), fps)) {
    qInfo().noquote() << "refresh: usual" << saved.dmDisplayFrequency << "Hz already fits" << fps << "fps";
    refreshRestore();
    return;
  }

  // Same resolution and colour depth; the highest refresh rate that's an exact multiple.
  DWORD best = 0;
  DEVMODEW mode = {};
  mode.dmSize = sizeof(mode);
  for (DWORD i = 0; EnumDisplaySettingsW(name.c_str(), i, &mode); ++i) {
    if (mode.dmPelsWidth != saved.dmPelsWidth || mode.dmPelsHeight != saved.dmPelsHeight) continue;
    if (mode.dmBitsPerPel != saved.dmBitsPerPel || (mode.dmDisplayFlags & DM_INTERLACED)) continue;
    if (isMultiple(actualHz(mode.dmDisplayFrequency), fps) && mode.dmDisplayFrequency > best) best = mode.dmDisplayFrequency;
  }
  if (!best) {
    qInfo().noquote() << "refresh: no mode on" << device << "fits" << fps << "fps; keeping" << current.dmDisplayFrequency << "Hz";
    refreshRestore();
    return;
  }
  if (current.dmDisplayFrequency == best) return;

  DEVMODEW next = saved;
  next.dmFields = DM_PELSWIDTH | DM_PELSHEIGHT | DM_BITSPERPEL | DM_DISPLAYFREQUENCY;
  next.dmDisplayFrequency = best;
  const LONG result = ChangeDisplaySettingsExW(name.c_str(), &next, nullptr, CDS_FULLSCREEN, nullptr);
  qInfo().noquote() << "refresh:" << device << current.dmDisplayFrequency << "->" << best << "Hz for" << fps << "fps"
                    << (result == DISP_CHANGE_SUCCESSFUL ? "ok" : QStringLiteral("FAILED (%1)").arg(result));
  if (result == DISP_CHANGE_SUCCESSFUL) m_modeDevice = device;
}

void DisplayMode::refreshRestore()
{
  if (m_modeDevice.isEmpty()) return;
  const std::wstring name = m_modeDevice.toStdWString();
  // Back to the mode saved in Windows' settings.
  const LONG result = ChangeDisplaySettingsExW(name.c_str(), nullptr, nullptr, 0, nullptr);
  qInfo().noquote() << "refresh: restore" << m_modeDevice << (result == DISP_CHANGE_SUCCESSFUL ? "ok" : "FAILED");
  m_modeDevice.clear();
}

HdrDisplay DisplayMode::displayCurrent(bool *ok) const
{
  if (!m_window) {
    *ok = false;
    return {};
  }
  return HdrSwitch::forWindow(m_window, ok);
}

bool DisplayMode::hdrSet(bool on)
{
  bool ok = false;
  const HdrDisplay display = displayCurrent(&ok);
  if (!ok || !display.hdrSupported) return false;
  if (display.hdrOn == on) return true;
  if (!m_hdrOriginal.contains(display.gdiName)) m_hdrOriginal.insert(display.gdiName, {display, display.hdrOn});
  qInfo().noquote() << "HDR" << (on ? "on" : "off") << "for" << display.gdiName << display.monitorName;
  const bool done = HdrSwitch::setHdr(display, on);
  if (done) m_hdrRequested.insert(display.gdiName, on);
  return done;
}

void DisplayMode::hdrRestore()
{
  for (auto it = m_hdrOriginal.cbegin(); it != m_hdrOriginal.cend(); ++it) {
    const auto &[display, wasOn] = it.value();
    qInfo().noquote() << "HDR restore" << display.gdiName << (wasOn ? "on" : "off");
    HdrSwitch::setHdr(display, wasOn);
    m_hdrRequested.insert(display.gdiName, wasOn);
  }
  m_hdrOriginal.clear();
}

void DisplayMode::restoreAll()
{
  m_refreshDone = false;
  m_hdrDone = false;
  const bool changedSomething = !m_modeDevice.isEmpty() || !m_hdrOriginal.isEmpty();
  refreshRestore();
  hdrRestore();
  if (changedSomething) emit changed(info());
}

QVariantMap DisplayMode::info() const
{
  bool ok = false;
  const HdrDisplay display = displayCurrent(&ok);
  QVariantMap info = ok ? display.toMap() : QVariantMap{};
  info.insert(QStringLiteral("found"), ok);
  if (ok && m_hdrRequested.contains(display.gdiName)) info.insert(QStringLiteral("hdrOn"), m_hdrRequested.value(display.gdiName));
  if (m_window) {
    DEVMODEW current = {};
    current.dmSize = sizeof(current);
    if (EnumDisplaySettingsW(monitorDevice(m_window).toStdWString().c_str(), ENUM_CURRENT_SETTINGS, &current)) {
      info.insert(QStringLiteral("refreshHz"), actualHz(current.dmDisplayFrequency));
    }
  }
  info.insert(QStringLiteral("refreshSwitched"), !m_modeDevice.isEmpty());
  return info;
}
