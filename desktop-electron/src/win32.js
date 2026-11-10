// The few Win32 calls the app window needs for mpv's child window (koffi, no native build).
const koffi = require('koffi');

const user32 = koffi.load('user32.dll');
const FindWindowExW = user32.func('intptr __stdcall FindWindowExW(intptr parent, intptr after, str16 cls, str16 title)');
const GetWindow = user32.func('intptr __stdcall GetWindow(intptr hwnd, uint32 cmd)');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(intptr hwnd, intptr after, int x, int y, int cx, int cy, uint32 flags)');
const EnableWindow = user32.func('bool __stdcall EnableWindow(intptr hwnd, bool enable)');
const IsWindowEnabled = user32.func('bool __stdcall IsWindowEnabled(intptr hwnd)');

const GetWindowLongPtrW = user32.func('intptr __stdcall GetWindowLongPtrW(intptr hwnd, int index)');
const SetWindowLongPtrW = user32.func('intptr __stdcall SetWindowLongPtrW(intptr hwnd, int index, intptr value)');

const GWL_STYLE = -16;
const WS_THICKFRAME = 0x40000;
const SWP_FRAMECHANGED = 0x20, SWP_NOZORDER = 0x4;
const GW_HWNDNEXT = 2;
const HWND_BOTTOM = 1;
const SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10, SWP_NOOWNERZORDER = 0x200;

/**
 * Keeps mpv's video window (class "mpv", a child of the app window) under Chromium's content
 * window ("Intermediate D3D Window"): started before the page, it ended up on top and the app
 * showed only black. Also disabled, so a click never lands on it: Windows then gives it to the
 * app window, i.e. the page. Returns true when the window exists.
 */
const videoChildSettle = (parent) => {
  const child = Number(FindWindowExW(parent, 0, 'mpv', null));
  if (!child) return false;
  if (Number(GetWindow(child, GW_HWNDNEXT))) {
    SetWindowPos(child, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
  }
  if (IsWindowEnabled(child)) EnableWindow(child, false);
  return true;
};

/**
 * Electron drops WS_THICKFRAME from transparent windows, and Windows only snaps windows that have
 * it: dragging to the left / right edge or a corner, Win+Left / Win+Right. (Maximising by
 * dragging to the top edge or Win+Up still does nothing on a transparent Electron window, even
 * with WS_CAPTION too; the maximise button does it.) Chromium's frameless
 * handling keeps the frame itself invisible (its WM_NCCALCSIZE makes the whole window client).
 * Returns true if the style had to be added.
 */
const snapStyleApply = (hwnd) => {
  const style = Number(GetWindowLongPtrW(hwnd, GWL_STYLE));
  if (style & WS_THICKFRAME) return false;
  SetWindowLongPtrW(hwnd, GWL_STYLE, style | WS_THICKFRAME);
  SetWindowPos(hwnd, 0, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
  return true;
};

// --- HDR state of the window's display (read only; desktop-qt-legacy's HdrSwitch::displays) ---
// Windows HDR is left to the user (always on for them); the player only shows it: its HDR pill's
// tooltip, or "HDR10 · SDR" when the display is SDR and mpv tone-maps.
const MonitorFromWindow = user32.func('intptr __stdcall MonitorFromWindow(intptr hwnd, uint32 flags)');
const GetMonitorInfoW = user32.func('bool __stdcall GetMonitorInfoW(intptr monitor, _Inout_ uint8_t *info)');
const GetDisplayConfigBufferSizes = user32.func('long __stdcall GetDisplayConfigBufferSizes(uint32 flags, _Out_ uint32_t *paths, _Out_ uint32_t *modes)');
const QueryDisplayConfig = user32.func('long __stdcall QueryDisplayConfig(uint32 flags, _Inout_ uint32_t *numPaths, _Inout_ uint8_t *paths, _Inout_ uint32_t *numModes, _Inout_ uint8_t *modes, intptr topology)');
const DisplayConfigGetDeviceInfo = user32.func('long __stdcall DisplayConfigGetDeviceInfo(_Inout_ uint8_t *packet)');

const QDC_ONLY_ACTIVE_PATHS = 2;
const PATH_SIZE = 72, MODE_SIZE = 64, HEADER_SIZE = 20;
const GET_SOURCE_NAME = 1, GET_ADVANCED_COLOR_INFO = 9, GET_ADVANCED_COLOR_INFO_2 = 15;

const wstring = (buf, offset, chars) => {
  const s = buf.toString('utf16le', offset, offset + chars * 2);
  const end = s.indexOf('\0');
  return end < 0 ? s : s.slice(0, end);
};

// DISPLAYCONFIG_DEVICE_INFO_HEADER { type, size, LUID adapterId, id } + payload.
const deviceInfo = (type, size, adapterLow, adapterHigh, id) => {
  const packet = Buffer.alloc(size);
  packet.writeUInt32LE(type, 0);
  packet.writeUInt32LE(size, 4);
  packet.writeUInt32LE(adapterLow, 8);
  packet.writeInt32LE(adapterHigh, 12);
  packet.writeUInt32LE(id, 16);
  return DisplayConfigGetDeviceInfo(packet) === 0 ? packet : null;
};

/** { hdrSupported, hdrOn } for the display the window is on; {} if Windows won't say. */
const displayHdr = (hwnd) => {
  try {
    // MONITORINFOEXW: cbSize, rcMonitor, rcWork, dwFlags, szDevice[32].
    const monitorInfo = Buffer.alloc(104);
    monitorInfo.writeUInt32LE(104, 0);
    if (!GetMonitorInfoW(MonitorFromWindow(hwnd, 2 /* NEAREST */), monitorInfo)) return {};
    const device = wstring(monitorInfo, 40, 32).toLowerCase();

    const numPaths = [0], numModes = [0];
    if (GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, numPaths, numModes) !== 0) return {};
    const paths = Buffer.alloc(numPaths[0] * PATH_SIZE), modes = Buffer.alloc(Math.max(1, numModes[0]) * MODE_SIZE);
    if (QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, numPaths, paths, numModes, modes, 0) !== 0) return {};

    for (let i = 0; i < numPaths[0]; i++) {
      const p = i * PATH_SIZE;
      // sourceInfo { LUID adapterId, id, ... } at 0; targetInfo { LUID adapterId, id, ... } at 20.
      const source = deviceInfo(GET_SOURCE_NAME, HEADER_SIZE + 64, paths.readUInt32LE(p), paths.readInt32LE(p + 4), paths.readUInt32LE(p + 8));
      if (!source || wstring(source, HEADER_SIZE, 32).toLowerCase() !== device) continue;
      const [low, high, id] = [paths.readUInt32LE(p + 20), paths.readInt32LE(p + 24), paths.readUInt32LE(p + 28)];
      // Windows 11 24H2+: HDR itself, apart from SDR "advanced colour" (ACM).
      const color2 = deviceInfo(GET_ADVANCED_COLOR_INFO_2, HEADER_SIZE + 16, low, high, id);
      if (color2) {
        const bits = color2.readUInt32LE(HEADER_SIZE);
        return { hdrSupported: Boolean(bits & 0x10), hdrOn: Boolean(bits & 0x20) };
      }
      const color = deviceInfo(GET_ADVANCED_COLOR_INFO, HEADER_SIZE + 12, low, high, id);
      if (color) {
        const bits = color.readUInt32LE(HEADER_SIZE);
        return { hdrSupported: Boolean(bits & 0x1), hdrOn: Boolean(bits & 0x2) };
      }
      return {};
    }
    return {};
  } catch {
    return {};
  }
};

module.exports = { videoChildSettle, snapStyleApply, displayHdr };
