@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package expo.modules.kageplayer

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import androidx.media3.exoplayer.offline.Download
import androidx.media3.exoplayer.offline.DownloadManager
import androidx.media3.exoplayer.scheduler.Requirements
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/** What to play: a URL (the server's direct stream), its auth headers, and where to start. */
class VideoSource : Record {
  @Field val uri: String = ""
  @Field val headers: Map<String, String> = emptyMap()
  @Field val startSeconds: Double = 0.0
  /** HLS playlist instead of a file (a server transcode); direct play leaves this false. */
  @Field val hls: Boolean = false
  /** The file id: a downloaded copy (cached under this key) plays from the device. */
  @Field val cacheKey: String? = null
}

/**
 * The Android side of kage-mobile's player and downloads:
 * - one native view (Media3 ExoPlayer drawing the picture and subtitles; no built-in controls),
 *   seen by JS through src/player/VideoSurface.tsx;
 * - the download engine ([KageDownloads], [KageDownloadService]) and the device's connectivity.
 * iOS will get its own implementation behind the same props, events and functions.
 */
class KagePlayerModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private var downloadListener: DownloadManager.Listener? = null
  private var networkCallback: ConnectivityManager.NetworkCallback? = null

  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  private fun networkState(cm: ConnectivityManager?): Map<String, Any?> {
    val caps = cm?.activeNetwork?.let { cm.getNetworkCapabilities(it) }
    val connected = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    return mapOf(
      "connected" to connected,
      "unmetered" to (connected && caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) == true),
    )
  }

  override fun definition() = ModuleDefinition {
    Name("KagePlayer")

    Events(EVENT_DOWNLOADS, EVENT_NETWORK)

    OnCreate {
      val ctx = appContext.reactContext?.applicationContext ?: return@OnCreate
      main.post {
        val listener = object : DownloadManager.Listener {
          override fun onDownloadChanged(downloadManager: DownloadManager, download: Download, finalException: Exception?) {
            sendEvent(EVENT_DOWNLOADS, mapOf("id" to download.request.id))
          }

          override fun onDownloadRemoved(downloadManager: DownloadManager, download: Download) {
            sendEvent(EVENT_DOWNLOADS, mapOf("id" to download.request.id))
          }

          override fun onRequirementsStateChanged(downloadManager: DownloadManager, requirements: Requirements, notMetRequirements: Int) {
            sendEvent(EVENT_DOWNLOADS, mapOf("id" to null))
          }

          override fun onInitialized(downloadManager: DownloadManager) {
            sendEvent(EVENT_DOWNLOADS, mapOf("id" to null))
          }
        }
        KageDownloads.manager(ctx).addListener(listener)
        downloadListener = listener
      }
      val cm = ctx.getSystemService(ConnectivityManager::class.java)
      val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = sendEvent(EVENT_NETWORK, networkState(cm))
        override fun onLost(network: Network) = sendEvent(EVENT_NETWORK, networkState(cm))
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = sendEvent(EVENT_NETWORK, networkState(cm))
      }
      try {
        cm?.registerDefaultNetworkCallback(callback)
        networkCallback = callback
      } catch (_: Exception) {
        /* no callback: the app's periodic server check still works */
      }
    }

    OnDestroy {
      val ctx = appContext.reactContext?.applicationContext
      val listener = downloadListener
      if (ctx != null && listener != null) main.post { KageDownloads.manager(ctx).removeListener(listener) }
      downloadListener = null
      networkCallback?.let { cb ->
        try {
          ctx?.getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(cb)
        } catch (_: Exception) {
          /* already gone */
        }
      }
      networkCallback = null
    }

    /** Server and token for the download service's own requests; null signs out (holds downloads). */
    AsyncFunction("configure") { serverUrl: String?, token: String? ->
      KagePrefs.save(context, serverUrl, token)
      KageDownloads.hold(context, KageDownloads.STOP_SIGNED_OUT, token.isNullOrEmpty())
    }.runOnQueue(Queues.MAIN)

    /** Downloads `uri` (an absolute /api/stream/<fileId> URL), cached under `fileId`. */
    AsyncFunction("downloadStart") { fileId: String, uri: String, title: String ->
      KageDownloads.start(context, fileId, uri, title)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("downloadRemove") { ids: List<String> -> KageDownloads.remove(context, ids) }.runOnQueue(Queues.MAIN)

    AsyncFunction("downloadPause") { ids: List<String> -> KageDownloads.pause(context, ids) }.runOnQueue(Queues.MAIN)

    AsyncFunction("downloadResume") { ids: List<String> -> KageDownloads.resume(context, ids) }.runOnQueue(Queues.MAIN)

    AsyncFunction("downloadRetry") { ids: List<String> -> KageDownloads.retry(context, ids) }.runOnQueue(Queues.MAIN)

    AsyncFunction("downloadsPause") { KageDownloads.pause(context, null) }.runOnQueue(Queues.MAIN)

    AsyncFunction("downloadsResume") { KageDownloads.resume(context, null) }.runOnQueue(Queues.MAIN)

    /** The app is offline (can't reach the server, or Go offline): unpaused downloads wait. */
    AsyncFunction("setOfflineHold") { on: Boolean ->
      KageDownloads.hold(context, KageDownloads.STOP_OFFLINE, on)
    }.runOnQueue(Queues.MAIN)

    /** Starts the service if something is waiting (call when the app comes to the foreground). */
    AsyncFunction("downloadsKick") { KageDownloads.kick(context) }.runOnQueue(Queues.MAIN)

    AsyncFunction("downloadsList") { KageDownloads.list(context) }.runOnQueue(Queues.MAIN)

    AsyncFunction("storageInfo") { KageDownloads.storage(context) }.runOnQueue(Queues.MAIN)

    AsyncFunction("setWifiOnly") { on: Boolean -> KageDownloads.setWifiOnly(context, on) }.runOnQueue(Queues.MAIN)

    AsyncFunction("networkState") { networkState(context.getSystemService(ConnectivityManager::class.java)) }

    /** The video codecs this device decodes and the HDR its screen shows ([KageCodecs]). */
    AsyncFunction("videoCapabilities") { KageCodecs.capabilities(context) }

    View(KagePlayerView::class) {
      Events("onPlaybackState", "onProgress", "onTracks", "onPlaybackError", "onFirstFrame")

      Prop("source") { view: KagePlayerView, source: VideoSource? -> view.sourceSet(source) }
      Prop("paused") { view: KagePlayerView, paused: Boolean -> view.pausedSet(paused) }
      Prop("speed") { view: KagePlayerView, speed: Double -> view.speedSet(speed) }
      Prop("subtitleLift") { view: KagePlayerView, lift: Double -> view.subtitleLiftSet(lift) }

      AsyncFunction("seekTo") { view: KagePlayerView, seconds: Double -> view.seekTo(seconds) }.runOnQueue(Queues.MAIN)
      AsyncFunction("seekToLive") { view: KagePlayerView -> view.liveSeek() }.runOnQueue(Queues.MAIN)
      AsyncFunction("selectAudio") { view: KagePlayerView, id: String -> view.audioSelect(id) }.runOnQueue(Queues.MAIN)
      AsyncFunction("selectText") { view: KagePlayerView, id: String? -> view.textSelect(id) }.runOnQueue(Queues.MAIN)

      OnViewDestroys { view: KagePlayerView -> view.release() }
    }
  }

  private companion object {
    const val EVENT_DOWNLOADS = "onDownloadsChanged"
    const val EVENT_NETWORK = "onNetworkChanged"
  }
}
