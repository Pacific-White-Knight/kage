@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package expo.modules.kageplayer

import android.app.PendingIntent
import android.content.Context
import android.net.Uri
import android.os.StatFs
import androidx.media3.common.util.NotificationUtil
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.datasource.cache.NoOpCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.exoplayer.offline.Download
import androidx.media3.exoplayer.offline.DownloadManager
import androidx.media3.exoplayer.offline.DownloadNotificationHelper
import androidx.media3.exoplayer.offline.DownloadRequest
import androidx.media3.exoplayer.offline.DownloadService
import androidx.media3.exoplayer.scheduler.Requirements
import java.io.File
import java.util.concurrent.Executors

/** Server URL, token and download settings, readable by the download service without JS. */
internal object KagePrefs {
  private const val FILE = "kage_player"
  private const val KEY_SERVER = "serverUrl"
  private const val KEY_TOKEN = "token"
  private const val KEY_WIFI_ONLY = "wifiOnly"

  private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

  fun save(context: Context, serverUrl: String?, token: String?) {
    prefs(context).edit().putString(KEY_SERVER, serverUrl?.trimEnd('/')).putString(KEY_TOKEN, token).apply()
  }

  fun serverUrl(context: Context): String? = prefs(context).getString(KEY_SERVER, null)

  fun token(context: Context): String? = prefs(context).getString(KEY_TOKEN, null)

  /** Download over Wi-Fi only (default on, as in the design). */
  fun wifiOnly(context: Context): Boolean = prefs(context).getBoolean(KEY_WIFI_ONLY, true)

  fun setWifiOnly(context: Context, on: Boolean) {
    prefs(context).edit().putBoolean(KEY_WIFI_ONLY, on).apply()
  }
}

/**
 * Kage's downloads: Media3's DownloadManager writing whole files (the server's direct stream,
 * `/api/stream/<fileId>`) into a SimpleCache in app-specific storage, keyed by file id. The player
 * reads the same cache (see [KagePlayerView]), so a downloaded file plays with no network.
 *
 * - One download at a time; resumes after a lost connection or a restart (partial ranges are kept).
 * - Requirements: Wi-Fi only (unmetered) or any connection, from [KagePrefs].
 * - Stop reasons: [STOP_PAUSED] (the user), [STOP_SIGNED_OUT], [STOP_OFFLINE] (the app is offline).
 * - Every call is made on the main thread (the manager's thread).
 */
internal object KageDownloads {
  const val STOP_PAUSED = 1
  const val STOP_SIGNED_OUT = 2
  const val STOP_OFFLINE = 3

  private const val CHANNEL = "kage_downloads"
  private const val DONE_NOTIFICATION_ID = 7102

  private var database: StandaloneDatabaseProvider? = null
  private var cache: SimpleCache? = null
  private var manager: DownloadManager? = null
  private var notifications: DownloadNotificationHelper? = null
  /** The app is offline: resumed downloads wait for it too. */
  private var offlineHeld = false

  val channelId get() = CHANNEL

  fun dir(context: Context): File = File(context.applicationContext.getExternalFilesDir(null) ?: context.applicationContext.filesDir, "downloads")

  @Synchronized
  private fun databaseOf(context: Context): StandaloneDatabaseProvider =
    database ?: StandaloneDatabaseProvider(context.applicationContext).also { database = it }

  /** The one cache for this folder (SimpleCache allows a single instance per folder). */
  @Synchronized
  fun cache(context: Context): SimpleCache =
    cache ?: SimpleCache(dir(context), NoOpCacheEvictor(), databaseOf(context)).also { cache = it }

  /** HTTP with the current token, aimed at the current server address (stored URLs follow a move). */
  fun upstream(context: Context): DataSource.Factory {
    val app = context.applicationContext
    val http = DataSource.Factory {
      val token = KagePrefs.token(app)
      DefaultHttpDataSource.Factory()
        .setAllowCrossProtocolRedirects(true)
        .setConnectTimeoutMs(15_000)
        .setReadTimeoutMs(30_000)
        .setDefaultRequestProperties(if (token.isNullOrEmpty()) emptyMap() else mapOf("Authorization" to "Bearer $token"))
        .createDataSource()
    }
    return ResolvingDataSource.Factory(http) { spec -> spec.withUri(rebase(app, spec.uri)) }
  }

  private fun rebase(context: Context, uri: Uri): Uri {
    val text = uri.toString()
    val at = text.indexOf("/api/stream/")
    val base = KagePrefs.serverUrl(context)
    if (at < 0 || base.isNullOrEmpty()) return uri
    return Uri.parse(base.trimEnd('/') + text.substring(at))
  }

  fun requirements(context: Context) =
    Requirements(if (KagePrefs.wifiOnly(context)) Requirements.NETWORK_UNMETERED else Requirements.NETWORK)

  @Synchronized
  fun manager(context: Context): DownloadManager {
    manager?.let { return it }
    val app = context.applicationContext
    val created = DownloadManager(app, databaseOf(app), cache(app), upstream(app), Executors.newFixedThreadPool(2))
    created.maxParallelDownloads = 1
    created.minRetryCount = 5
    created.requirements = requirements(app)
    created.addListener(object : DownloadManager.Listener {
      override fun onDownloadChanged(downloadManager: DownloadManager, download: Download, finalException: Exception?) {
        terminalNotify(app, download)
      }
    })
    manager = created
    return created
  }

  fun notifications(context: Context): DownloadNotificationHelper =
    notifications ?: DownloadNotificationHelper(context.applicationContext, CHANNEL).also { notifications = it }

  fun launchIntent(context: Context): PendingIntent? {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  /** The title JS passed at download time ("Severance S2 · E4"). */
  fun titleOf(download: Download): String = try {
    String(download.request.data, Charsets.UTF_8)
  } catch (_: Exception) {
    ""
  }

  private fun terminalNotify(context: Context, download: Download) {
    val title = titleOf(download)
    val notification = when (download.state) {
      Download.STATE_COMPLETED ->
        notifications(context).buildDownloadCompletedNotification(context, R.drawable.kage_download_icon, launchIntent(context), title.ifEmpty { null })
      Download.STATE_FAILED ->
        notifications(context).buildDownloadFailedNotification(context, R.drawable.kage_download_icon, launchIntent(context), title.ifEmpty { null })
      else -> return
    }
    try {
      NotificationUtil.setNotification(context, DONE_NOTIFICATION_ID, notification)
    } catch (_: Exception) {
      /* notifications off */
    }
  }

  // ---------- commands (main thread) ----------

  fun start(context: Context, fileId: String, uri: String, title: String) {
    val request = DownloadRequest.Builder(fileId, Uri.parse(uri))
      .setCustomCacheKey(fileId)
      .setData(title.toByteArray(Charsets.UTF_8))
      .build()
    manager(context)
    serviceSend(context) { DownloadService.sendAddDownload(context, KageDownloadService::class.java, request, true) }
  }

  fun remove(context: Context, ids: List<String>) {
    val m = manager(context)
    ids.forEach { m.removeDownload(it) }
  }

  fun pause(context: Context, ids: List<String>?) {
    val m = manager(context)
    for (download in all(context)) {
      if (ids != null && download.request.id !in ids) continue
      if (download.state == Download.STATE_COMPLETED || download.state == Download.STATE_FAILED) continue
      m.setStopReason(download.request.id, STOP_PAUSED)
    }
  }

  fun resume(context: Context, ids: List<String>?) {
    val m = manager(context)
    var released = false
    for (download in all(context)) {
      if (ids != null && download.request.id !in ids) continue
      if (download.stopReason == STOP_PAUSED) {
        m.setStopReason(download.request.id, if (offlineHeld) STOP_OFFLINE else Download.STOP_REASON_NONE)
        released = !offlineHeld
      }
    }
    if (released) wake(context) else kick(context)
  }

  /** Failed downloads start over from where they stopped; paused ones resume. */
  fun retry(context: Context, ids: List<String>) {
    val m = manager(context)
    var released = false
    for (download in all(context)) {
      if (download.request.id !in ids) continue
      if (download.state == Download.STATE_FAILED) {
        serviceSend(context) { DownloadService.sendAddDownload(context, KageDownloadService::class.java, download.request, true) }
      } else if (download.stopReason != Download.STOP_REASON_NONE) {
        m.setStopReason(download.request.id, Download.STOP_REASON_NONE)
        released = true
      }
    }
    if (released) wake(context) else kick(context)
  }

  /** Holds every unpaused download (signed out, offline) or releases the ones held for `reason`. */
  fun hold(context: Context, reason: Int, on: Boolean) {
    if (reason == STOP_OFFLINE) offlineHeld = on
    val m = manager(context)
    var released = false
    for (download in all(context)) {
      if (download.state == Download.STATE_COMPLETED || download.state == Download.STATE_FAILED) continue
      if (on && download.stopReason == Download.STOP_REASON_NONE) m.setStopReason(download.request.id, reason)
      if (!on && download.stopReason == reason) {
        m.setStopReason(download.request.id, Download.STOP_REASON_NONE)
        released = true
      }
    }
    if (on) return
    if (released) wake(context) else kick(context)
  }

  fun setWifiOnly(context: Context, on: Boolean) {
    KagePrefs.setWifiOnly(context, on)
    manager(context).requirements = requirements(context)
    kick(context)
  }

  /** Starts the service when something is waiting to download (after a restart, a resume, ...). */
  fun kick(context: Context) {
    if (KagePrefs.token(context).isNullOrEmpty()) return
    val waiting = all(context).any {
      it.stopReason == Download.STOP_REASON_NONE && (it.state == Download.STATE_QUEUED || it.state == Download.STATE_DOWNLOADING || it.state == Download.STATE_RESTARTING)
    }
    if (waiting) wake(context)
  }

  /** Starts (or keeps) the service in the foreground and lets the manager run. */
  private fun wake(context: Context) {
    if (KagePrefs.token(context).isNullOrEmpty()) return
    serviceSend(context) { DownloadService.sendResumeDownloads(context, KageDownloadService::class.java, true) }
  }

  /** Starting a service from the background throws on newer Android: downloads then wait for the next kick. */
  private inline fun serviceSend(context: Context, send: () -> Unit) {
    try {
      send()
    } catch (_: Exception) {
      /* app in the background */
    }
  }

  // ---------- state ----------

  /** Every download: the index (completed, failed, stopped) overlaid with the live ones. */
  fun all(context: Context): List<Download> {
    val m = manager(context)
    val byId = LinkedHashMap<String, Download>()
    try {
      m.downloadIndex.getDownloads().use { cursor ->
        while (cursor.moveToNext()) byId[cursor.download.request.id] = cursor.download
      }
    } catch (_: Exception) {
      /* index not readable yet */
    }
    for (download in m.currentDownloads) byId[download.request.id] = download
    return byId.values.toList()
  }

  fun list(context: Context): List<Map<String, Any?>> {
    val m = manager(context)
    val notMet = m.notMetRequirements
    return all(context).map { download ->
      val total = download.contentLength
      mapOf(
        "id" to download.request.id,
        "state" to stateOf(download, notMet),
        "bytesDownloaded" to download.bytesDownloaded.toDouble(),
        "totalBytes" to if (total > 0) total.toDouble() else 0.0,
        "percent" to download.percentDownloaded.toDouble().coerceAtLeast(0.0),
      )
    }
  }

  private fun stateOf(download: Download, notMet: Int): String = when (download.state) {
    Download.STATE_COMPLETED -> "done"
    Download.STATE_FAILED -> "failed"
    Download.STATE_REMOVING -> "removing"
    Download.STATE_DOWNLOADING -> "downloading"
    Download.STATE_STOPPED -> when (download.stopReason) {
      STOP_SIGNED_OUT -> "waitingSignIn"
      STOP_OFFLINE -> "waitingNetwork"
      else -> "paused"
    }
    else -> when {
      notMet and Requirements.NETWORK_UNMETERED != 0 -> "waitingWifi"
      notMet and Requirements.NETWORK != 0 -> "waitingNetwork"
      else -> "queued"
    }
  }

  /** Bytes in Kage's downloads, and the device's free and total space. */
  fun storage(context: Context): Map<String, Any?> {
    val folder = dir(context).apply { mkdirs() }
    val stat = StatFs(folder.path)
    return mapOf(
      "usedBytes" to cache(context).cacheSpace.toDouble(),
      "freeBytes" to stat.availableBytes.toDouble(),
      "totalBytes" to stat.totalBytes.toDouble(),
    )
  }
}
