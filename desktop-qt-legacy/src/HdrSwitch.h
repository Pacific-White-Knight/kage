#pragma once

#include <QList>
#include <QString>
#include <QVariantMap>

#include <windows.h>

/** One active display, as Windows' DisplayConfig sees it. */
struct HdrDisplay
{
  QString gdiName;      // "\\.\DISPLAY1" (matches MONITORINFOEX::szDevice)
  QString monitorName;  // friendly name from EDID
  bool hdrSupported = false;
  bool hdrOn = false;            // the "Use HDR" toggle
  bool advancedColorActive = false;
  int bitsPerColor = 0;
  int colorMode = -1;            // 24H2: 0 SDR, 1 WCG, 2 HDR; -1 if unknown
  bool api24h2 = false;          // answered by DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO_2
  LUID adapterId{};
  UINT32 targetId = 0;

  QVariantMap toMap() const;
};

/**
 * Query and toggle Windows "Use HDR" per display. Uses the Windows 11 24H2 HDR-specific calls
 * (which report HDR separately from Auto Color Management), and the older advanced-colour calls
 * when those aren't available.
 */
namespace HdrSwitch {
QList<HdrDisplay> displays();
/** The display a window is (mostly) on; `ok` false if it can't be matched. */
HdrDisplay forWindow(HWND hwnd, bool *ok = nullptr);
bool setHdr(const HdrDisplay &display, bool on);
}
