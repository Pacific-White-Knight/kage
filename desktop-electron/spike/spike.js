// Spike: transparent Electron window + mpv.exe as a child window underneath the page.
//   npx electron spike/spike.js <video file> <out dir>
// Writes report.json and shots (window area only, while it's in front) to <out dir>, then quits.
const { app, BrowserWindow, desktopCapturer, screen } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const koffi = require('koffi');

const [file, outDir] = process.argv.slice(-2);
const user32 = koffi.load('user32.dll');
const RECT = koffi.struct('RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
const POINT = koffi.struct('POINT', { x: 'long', y: 'long' });
const EnumProc = koffi.proto('bool __stdcall EnumProc(intptr hwnd, intptr lparam)');
const EnumChildWindows = user32.func('bool __stdcall EnumChildWindows(intptr parent, EnumProc *cb, intptr lparam)');
const GetClassNameW = user32.func('int __stdcall GetClassNameW(intptr hwnd, _Out_ uint16_t *buf, int max)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(intptr hwnd, _Out_ RECT *rect)');
const WindowFromPoint = user32.func('intptr __stdcall WindowFromPoint(POINT pt)');
const GetWindowLongPtrW = user32.func('intptr __stdcall GetWindowLongPtrW(intptr hwnd, int index)');
const GetForegroundWindow = user32.func('intptr __stdcall GetForegroundWindow()');
const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr hwnd, intptr pid)');
const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32 a, uint32 b, bool on)');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(intptr hwnd)');
const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(intptr hwnd)');
const GetCurrentThreadId = koffi.load('kernel32.dll').func('uint32 __stdcall GetCurrentThreadId()');
const front = (hwnd) => {
  for (let i = 0; i < 5 && Number(GetForegroundWindow()) !== hwnd; i++) {
    const fg = GetWindowThreadProcessId(GetForegroundWindow(), 0), me = GetCurrentThreadId();
    AttachThreadInput(me, fg, true); BringWindowToTop(hwnd); SetForegroundWindow(hwnd); AttachThreadInput(me, fg, false);
  }
};
const SetProcessDpiAwarenessContext = user32.func('bool __stdcall SetProcessDpiAwarenessContext(intptr value)');

const className = (hwnd) => {
  const buf = new Uint16Array(256);
  const n = GetClassNameW(hwnd, buf, 256);
  return String.fromCharCode(...buf.slice(0, n));
};
const rectOf = (hwnd) => { const r = {}; GetWindowRect(hwnd, r); return r; };
const children = (hwnd) => {
  const out = [];
  const cb = koffi.register((h) => { out.push(h); return true; }, koffi.pointer(EnumProc));
  EnumChildWindows(hwnd, cb, 0);
  koffi.unregister(cb);
  return out.map((h) => ({ hwnd: Number(h), cls: className(h), rect: rectOf(h), ex: Number(GetWindowLongPtrW(h, -20)).toString(16) }));
};

const page = `<!doctype html><html><head><style>
  html,body{margin:0;height:100%;background:transparent;font:16px system-ui;color:#fff}
  .bar{height:56px;background:#0B0B0D;display:flex;align-items:center;padding:0 20px;gap:12px}
  .mid{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)}
  button{font:16px system-ui;padding:12px 20px;border-radius:8px;border:0;background:#E8BC5A;color:#111}
  .controls{position:absolute;left:0;right:0;bottom:0;height:90px;background:linear-gradient(transparent,rgba(0,0,0,.8));display:flex;align-items:center;padding:0 24px}
</style></head><body>
  <div class="bar">Media Ninja spike <button id="top">Top button</button></div>
  <div class="mid"><button id="mid">Over the video</button></div>
  <div class="controls"><button id="ctl">Controls</button></div>
</body></html>`;

app.whenReady().then(async () => {
  SetProcessDpiAwarenessContext(-4);
  fs.mkdirSync(outDir, { recursive: true });
  const win = new BrowserWindow({ width: 1400, height: 850, x: 400, y: 200, transparent: true, frame: false, backgroundColor: '#00000000', show: false });
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page));
  win.show();
  win.focus();
  const hwnd = Number(win.getNativeWindowHandle().readBigUInt64LE(0));
  const report = { hwnd, cls: className(hwnd), ex: Number(GetWindowLongPtrW(hwnd, -20)).toString(16), before: children(hwnd) };

  const mpv = spawn(path.join(__dirname, '..', 'vendor', 'mpv', 'mpv.exe'), [
    `--wid=${hwnd}`, '--start=900', '--mute=yes', '--no-osc', '--no-input-default-bindings', '--input-cursor=no',
    '--input-vo-keyboard=no', '--vo=gpu-next', '--gpu-api=d3d11', '--hwdec=d3d11va', '--keep-open=yes', file,
  ], { stdio: 'ignore' });

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name) => {
    front(hwnd);
    await wait(300);
    if (Number(GetForegroundWindow()) !== hwnd) return `${name}: not in front, skipped`;
    const b = win.getBounds();
    const d = screen.getDisplayMatching(b);
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: d.size.width * d.scaleFactor, height: d.size.height * d.scaleFactor } });
    const src = sources.find((s) => s.display_id === String(d.id)) || sources[0];
    const s = d.scaleFactor;
    const img = src.thumbnail.crop({ x: Math.round((b.x - d.bounds.x) * s), y: Math.round((b.y - d.bounds.y) * s), width: Math.round(b.width * s), height: Math.round(b.height * s) });
    fs.writeFileSync(path.join(outDir, `${name}.png`), img.resize({ width: Math.round(b.width * s / 2) }).toPNG());
    return `${name}: captured`;
  };
  const hitTest = async () => {
    const out = {};
    for (const id of ['top', 'mid', 'ctl']) {
      const r = await win.webContents.executeJavaScript(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      const b = win.getContentBounds();
      const s = screen.getDisplayMatching(b).scaleFactor;
      const h = Number(WindowFromPoint({ x: Math.round((b.x + r.x) * s), y: Math.round((b.y + r.y) * s) }));
      out[id] = { hwnd: h, cls: className(h), isMain: h === hwnd };
    }
    return out;
  };

  await wait(6000);
  report.after = children(hwnd);
  report.hit = await hitTest();
  report.shots = [await shot('1-normal')];
  win.setBounds({ x: 300, y: 150, width: 1000, height: 650 });
  await wait(1500);
  report.afterResize = children(hwnd).map((c) => ({ cls: c.cls, rect: c.rect }));
  report.mainRect = rectOf(hwnd);
  report.shots.push(await shot('2-resized'));
  win.maximize();
  await wait(1500);
  report.maximized = win.isMaximized();
  report.afterMaximize = children(hwnd).map((c) => ({ cls: c.cls, rect: c.rect }));
  report.mainRectMax = rectOf(hwnd);
  report.shots.push(await shot('3-maximized'));
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  mpv.kill();
  app.quit();
});
