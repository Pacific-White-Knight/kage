#include "HdrSwitch.h"

#include <QDebug>

#include <vector>

QVariantMap HdrDisplay::toMap() const
{
  return {
      {QStringLiteral("gdiName"), gdiName},
      {QStringLiteral("monitorName"), monitorName},
      {QStringLiteral("hdrSupported"), hdrSupported},
      {QStringLiteral("hdrOn"), hdrOn},
      {QStringLiteral("advancedColorActive"), advancedColorActive},
      {QStringLiteral("bitsPerColor"), bitsPerColor},
      {QStringLiteral("colorMode"), colorMode},
      {QStringLiteral("api24h2"), api24h2},
  };
}

QList<HdrDisplay> HdrSwitch::displays()
{
  QList<HdrDisplay> out;
  UINT32 pathCount = 0, modeCount = 0;
  if (GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &pathCount, &modeCount) != ERROR_SUCCESS) return out;
  std::vector<DISPLAYCONFIG_PATH_INFO> paths(pathCount);
  std::vector<DISPLAYCONFIG_MODE_INFO> modes(modeCount);
  if (QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &pathCount, paths.data(), &modeCount, modes.data(), nullptr) != ERROR_SUCCESS) {
    return out;
  }
  paths.resize(pathCount);

  for (const DISPLAYCONFIG_PATH_INFO &path : paths) {
    HdrDisplay d;
    d.adapterId = path.targetInfo.adapterId;
    d.targetId = path.targetInfo.id;

    DISPLAYCONFIG_SOURCE_DEVICE_NAME source = {};
    source.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME;
    source.header.size = sizeof(source);
    source.header.adapterId = path.sourceInfo.adapterId;
    source.header.id = path.sourceInfo.id;
    if (DisplayConfigGetDeviceInfo(&source.header) == ERROR_SUCCESS) d.gdiName = QString::fromWCharArray(source.viewGdiDeviceName);

    DISPLAYCONFIG_TARGET_DEVICE_NAME target = {};
    target.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME;
    target.header.size = sizeof(target);
    target.header.adapterId = d.adapterId;
    target.header.id = d.targetId;
    if (DisplayConfigGetDeviceInfo(&target.header) == ERROR_SUCCESS) d.monitorName = QString::fromWCharArray(target.monitorFriendlyDeviceName);

    DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO_2 color2 = {};
    color2.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO_2;
    color2.header.size = sizeof(color2);
    color2.header.adapterId = d.adapterId;
    color2.header.id = d.targetId;
    if (DisplayConfigGetDeviceInfo(&color2.header) == ERROR_SUCCESS) {
      d.api24h2 = true;
      d.hdrSupported = color2.highDynamicRangeSupported;
      d.hdrOn = color2.highDynamicRangeUserEnabled;
      d.advancedColorActive = color2.advancedColorActive;
      d.bitsPerColor = int(color2.bitsPerColorChannel);
      d.colorMode = int(color2.activeColorMode);
    } else {
      DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO color = {};
      color.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO;
      color.header.size = sizeof(color);
      color.header.adapterId = d.adapterId;
      color.header.id = d.targetId;
      if (DisplayConfigGetDeviceInfo(&color.header) == ERROR_SUCCESS) {
        d.hdrSupported = color.advancedColorSupported;
        d.hdrOn = color.advancedColorEnabled;
        d.advancedColorActive = color.advancedColorEnabled;
        d.bitsPerColor = int(color.bitsPerColorChannel);
      }
    }
    out << d;
  }
  return out;
}

HdrDisplay HdrSwitch::forWindow(HWND hwnd, bool *ok)
{
  if (ok) *ok = false;
  MONITORINFOEXW info = {};
  info.cbSize = sizeof(info);
  if (!GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &info)) return {};
  const QString device = QString::fromWCharArray(info.szDevice);
  for (const HdrDisplay &d : displays()) {
    if (d.gdiName.compare(device, Qt::CaseInsensitive) == 0) {
      if (ok) *ok = true;
      return d;
    }
  }
  return {};
}

bool HdrSwitch::setHdr(const HdrDisplay &display, bool on)
{
  LONG result;
  if (display.api24h2) {
    DISPLAYCONFIG_SET_HDR_STATE state = {};
    state.header.type = DISPLAYCONFIG_DEVICE_INFO_SET_HDR_STATE;
    state.header.size = sizeof(state);
    state.header.adapterId = display.adapterId;
    state.header.id = display.targetId;
    state.enableHdr = on ? 1 : 0;
    result = DisplayConfigSetDeviceInfo(&state.header);
  } else {
    DISPLAYCONFIG_SET_ADVANCED_COLOR_STATE state = {};
    state.header.type = DISPLAYCONFIG_DEVICE_INFO_SET_ADVANCED_COLOR_STATE;
    state.header.size = sizeof(state);
    state.header.adapterId = display.adapterId;
    state.header.id = display.targetId;
    state.enableAdvancedColor = on ? 1 : 0;
    result = DisplayConfigSetDeviceInfo(&state.header);
  }
  if (result != ERROR_SUCCESS) qWarning() << "HDR switch" << display.gdiName << (on ? "on" : "off") << "failed, error" << result;
  return result == ERROR_SUCCESS;
}
