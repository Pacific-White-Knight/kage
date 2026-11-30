/** A YouTube video id (TMDB's trailer `key`): 11 characters today; a little slack, nothing else. */
const KEY = /^[A-Za-z0-9_-]{6,20}$/;

export const trailerKeyValid = (raw: unknown): raw is string => typeof raw === 'string' && KEY.test(raw);

/** Only the YouTube player may load; the page's own script and style are inline. */
export const TRAILER_EMBED_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'frame-src https://www.youtube-nocookie.com',
  "frame-ancestors 'self'",
].join('; ');

/**
 * The page every client plays trailers in: the web overlay frames it, kage-mobile opens it in a
 * WebView. YouTube's embed refuses to play (error 153) without a real http(s) page address, which
 * a WebView given inline HTML, an `app://` page or a packaged TV app doesn't have; this page lives
 * on the server, so it does. It reports to whoever opened it, as a JSON string
 * `{ source: 'kage-trailer', event, code? }`, through `window.ReactNativeWebView` or
 * `parent.postMessage`:
 * - `error` with YouTube's code (101/150: the owner turned off embedding; 100: removed or private);
 * - `ended` when the trailer finishes;
 * - `close` for Escape while this page (not the YouTube frame) has focus.
 * Captions are switched off when playback starts.
 */
export const trailerEmbedHtml = (key: string): string => `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<title>Trailer</title>
<style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#000}
iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
</style>
</head><body>
<iframe id="yt" title="Trailer" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen></iframe>
<script>
(function () {
  var key = ${JSON.stringify(key)};
  var frame = document.getElementById('yt');
  frame.src = 'https://www.youtube-nocookie.com/embed/' + key + '?enablejsapi=1&autoplay=1&playsinline=1&rel=0'
    + '&iv_load_policy=3&modestbranding=1&cc_load_policy=0&origin=' + encodeURIComponent(location.origin);
  var command = function (func, args) {
    try { frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func: func, args: args || [] }), '*'); } catch (e) {}
  };

  var send = function (event, code) {
    var text = JSON.stringify({ source: 'kage-trailer', event: event, code: code });
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(text);
    if (window.parent !== window) window.parent.postMessage(text, '*');
  };

  // The player only reports events after a "listening" message, and isn't ready when the frame's
  // load event fires, so ask until it answers.
  var asked = 0;
  var listen = setInterval(function () {
    if (++asked > 120) clearInterval(listen);
    try { frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1 }), '*'); } catch (e) {}
  }, 250);

  var done = false;
  // Captions start on by themselves when the uploader made them default (or for the viewer's
  // language); there's no setting to stop that, so unload them once playback starts. The CC
  // button still turns them back on.
  var captionsOff = false;
  window.addEventListener('message', function (e) {
    if (e.source !== frame.contentWindow) return;
    var d;
    try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (x) { return; }
    if (!d || !d.event) return;
    clearInterval(listen);
    var state = d.event === 'onStateChange' ? d.info
      : (d.event === 'infoDelivery' && d.info && typeof d.info.playerState === 'number' ? d.info.playerState : null);
    if (state === 1 && !captionsOff) {
      captionsOff = true;
      command('unloadModule', ['captions']);
      command('unloadModule', ['cc']);
    }
    if (d.event === 'onError' && !done) { done = true; send('error', d.info); }
    if (state === 0 && !done) { done = true; send('ended'); }
  });

  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') send('close'); });
})();
</script>
</body></html>
`;
