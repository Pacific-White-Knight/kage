package expo.modules.audioengine

import android.content.ContentValues
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.StatFs
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * Downloads albums and playlists for offline play, one track at a time, in order.
 *
 * - Files live in the app's private storage (`downloads/<trackId>.audio`), one per track even when
 *   several downloads include it. The player plays them instead of streaming (PlaybackService
 *   resolves `kageamp://track/<id>` to the file when it exists).
 * - "Wi-Fi only" waits on metered networks unless "Download now" allowed mobile data once;
 *   offline mode or no network waits too. A failed track marks its download failed (Retry).
 * - Runs on its own thread; [DownloadService] keeps the process alive in the background.
 */
internal class DownloadEngine private constructor(private val context: Context) {
  private val db = LibraryDb.get(context)
  private val dir = File(context.filesDir, "downloads").apply { mkdirs() }
  private val lock = Object()

  /** The download being worked on and its live progress. */
  @Volatile private var activeKey: String? = null
  @Volatile private var activeBytes = 0L
  @Volatile private var stopActive = false
  @Volatile private var allowCellular = false
  @Volatile private var blockedReason: String? = null

  /** Called (throttled) when anything about downloads changes. Set by the React module. */
  @Volatile var onUpdate: (() -> Unit)? = null
  private var lastNotify = 0L

  init {
    Thread({ loop() }, "kageamp-downloads").apply { isDaemon = true }.start()
    val cm = context.getSystemService(ConnectivityManager::class.java)
    try {
      cm?.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = wake()
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = wake()
        override fun onLost(network: Network) = wake()
      })
    } catch (_: Exception) {
      /* no callback: the loop still re-checks every 30 s */
    }
  }

  // ---------- commands ----------

  /** Download an album (`album`) or playlist (`playlist`, id `liked` for Liked tracks). */
  fun enqueue(kind: String, refId: String, title: String, coverUrl: String?) {
    val key = "$kind:$refId"
    val w = db.writableDatabase
    w.beginTransaction()
    try {
      w.insertWithOnConflict("downloads", null, ContentValues().apply {
        put("key", key); put("kind", kind); put("refId", refId); put("title", title); put("coverUrl", coverUrl)
        put("state", "queued"); putNull("error"); put("addedAt", System.currentTimeMillis())
      }, android.database.sqlite.SQLiteDatabase.CONFLICT_REPLACE)
      refreshItems(key, kind, refId)
      w.setTransactionSuccessful()
    } finally {
      w.endTransaction()
    }
    DownloadService.start(context)
    changed(force = true)
    wake()
  }

  /**
   * Download an Audio library collection (audiobook, radio show): its parts in order. The
   * collection's details are kept too, so it can be browsed and played offline.
   */
  fun enqueueAudio(collectionId: String, title: String, coverUrl: String?, partIds: List<String>, sizes: Map<String, Long>, json: String) {
    val key = "$KIND_AUDIO:$collectionId"
    db.audioCollectionPut(collectionId, json, sizes)
    val w = db.writableDatabase
    w.beginTransaction()
    try {
      w.insertWithOnConflict("downloads", null, ContentValues().apply {
        put("key", key); put("kind", KIND_AUDIO); put("refId", collectionId); put("title", title); put("coverUrl", coverUrl)
        put("state", "queued"); putNull("error"); put("addedAt", System.currentTimeMillis())
      }, android.database.sqlite.SQLiteDatabase.CONFLICT_REPLACE)
      w.delete("download_items", "downloadKey = ?", arrayOf(key))
      partIds.forEachIndexed { i, id ->
        w.insert("download_items", null, ContentValues().apply { put("downloadKey", key); put("trackId", id); put("pos", i) })
      }
      w.setTransactionSuccessful()
    } finally {
      w.endTransaction()
    }
    DownloadService.start(context)
    changed(force = true)
    wake()
  }

  fun pause(key: String) = setState(key, "paused")

  fun resume(key: String) = setState(key, "queued", clearError = true)

  fun retry(key: String) = setState(key, "queued", clearError = true)

  fun pauseAll() {
    db.writableDatabase.execSQL("UPDATE downloads SET state = 'paused' WHERE state = 'queued'")
    stopActive = activeKey != null
    changed(force = true)
  }

  fun resumeAll() {
    db.writableDatabase.execSQL("UPDATE downloads SET state = 'queued', error = NULL WHERE state IN ('paused', 'failed')")
    DownloadService.start(context)
    changed(force = true)
    wake()
  }

  /** Cancel (in progress) or remove (done): deletes files no other download needs. */
  fun remove(key: String) {
    if (activeKey == key) stopActive = true
    val w = db.writableDatabase
    w.delete("downloads", "key = ?", arrayOf(key))
    w.delete("download_items", "downloadKey = ?", arrayOf(key))
    if (key.startsWith("$KIND_AUDIO:")) db.audioCollectionDelete(key.removePrefix("$KIND_AUDIO:"))
    deleteOrphans()
    changed(force = true)
  }

  /** "Download now" on the Waiting for Wi-Fi banner: mobile data until the queue is empty. */
  fun allowCellularOnce() {
    allowCellular = true
    DownloadService.start(context)
    changed(force = true)
    wake()
  }

  /** New catalogue: playlists (and Liked tracks) may have gained tracks. */
  fun catalogueChanged() {
    val rows = db.readableDatabase.rawQuery("SELECT key, kind, refId FROM downloads", null).use { c ->
      generateSequence { if (c.moveToNext()) Triple(c.getString(0), c.getString(1), c.getString(2)) else null }.toList()
    }
    for ((key, kind, refId) in rows) {
      refreshItems(key, kind, refId)
      if (missingCount(key) > 0) db.writableDatabase.execSQL("UPDATE downloads SET state = 'queued' WHERE key = ? AND state = 'done'", arrayOf(key))
    }
    changed(force = true)
    wake()
  }

  // ---------- queries ----------

  fun fileFor(trackId: String): File? {
    val f = File(dir, "$trackId.audio")
    return if (f.exists()) f else null
  }

  /** Every download with its progress, newest first, for the Downloads tab. */
  fun list(): List<Map<String, Any?>> {
    val rows = db.readableDatabase.rawQuery(
      """SELECT d.key, d.kind, d.refId, d.title, d.coverUrl, d.state, d.error, d.addedAt,
                (SELECT COUNT(*) FROM download_items i WHERE i.downloadKey = d.key) AS total,
                (SELECT COUNT(*) FROM download_items i JOIN download_files f ON f.trackId = i.trackId WHERE i.downloadKey = d.key) AS done,
                (SELECT COALESCE(SUM(COALESCE(t.size, s.size)), 0) FROM download_items i LEFT JOIN tracks t ON t.id = i.trackId
                   LEFT JOIN audio_part_sizes s ON s.partId = i.trackId WHERE i.downloadKey = d.key) AS bytesTotal,
                (SELECT COALESCE(SUM(f.size), 0) FROM download_items i JOIN download_files f ON f.trackId = i.trackId WHERE i.downloadKey = d.key) AS bytesDone
           FROM downloads d ORDER BY d.addedAt""",
      null,
    ).use { c ->
      generateSequence {
        if (!c.moveToNext()) {
          null
        } else {
          val key = c.str("key")
          val stored = c.str("state") ?: "queued"
          val active = key == activeKey
          val total = c.int("total")
          val done = c.int("done")
          val state = when {
            stored == "queued" && total > 0 && done == total -> "done"
            stored == "queued" && active -> "downloading"
            stored == "queued" && blockedReason != null -> blockedReason
            else -> stored
          }
          mapOf(
            "key" to key, "kind" to c.str("kind"), "refId" to c.str("refId"), "title" to c.str("title"),
            "coverUrl" to c.str("coverUrl"), "state" to state, "error" to c.str("error"),
            "addedAt" to (c.longOrNull("addedAt") ?: 0L).toDouble(),
            "trackCount" to total, "doneCount" to done,
            "bytesTotal" to (c.longOrNull("bytesTotal") ?: 0L).toDouble(),
            "bytesDone" to ((c.longOrNull("bytesDone") ?: 0L) + if (active) activeBytes else 0L).toDouble(),
          )
        }
      }.toList()
    }
    return rows
  }

  fun storage(): Map<String, Any?> {
    val used = db.readableDatabase.rawQuery("SELECT COALESCE(SUM(size), 0) FROM download_files", null).use { if (it.moveToFirst()) it.getLong(0) else 0L }
    val stat = StatFs(dir.path)
    return mapOf("usedBytes" to used.toDouble(), "freeBytes" to stat.availableBytes.toDouble(), "totalBytes" to stat.totalBytes.toDouble())
  }

  // ---------- worker ----------

  /** Covers of downloaded tracks are all kept (see [coversBackfill]); false = check again. */
  @Volatile private var coversKept = false
  private var coversNextTry = 0L

  /**
   * Keeps the covers of every downloaded track on the phone (ArtworkProvider.keep), so the lock
   * screen and car show them offline. Downloads made before covers were kept get them here, once
   * the server is reachable; it stops at the first failure and tries again in 10 minutes.
   */
  private fun coversBackfill() {
    if (coversKept || System.currentTimeMillis() < coversNextTry || EnginePrefs.offlineMode(context) || !EnginePrefs.signedIn(context)) return
    val paths = db.readableDatabase.rawQuery(
      """SELECT DISTINCT COALESCE(t.coverUrl, a.coverUrl) FROM download_files f JOIN tracks t ON t.id = f.trackId
           LEFT JOIN albums a ON a.id = t.albumId""",
      null,
    ).use { c -> generateSequence { if (c.moveToNext()) c.getString(0) else null }.toList() }
    for (path in paths) {
      if (!ArtworkProvider.keep(context, path)) {
        coversNextTry = System.currentTimeMillis() + 10 * 60_000L
        return
      }
    }
    coversKept = true
  }

  private fun coverPathOf(trackId: String): String? = db.readableDatabase.rawQuery(
    "SELECT COALESCE(t.coverUrl, a.coverUrl) FROM tracks t LEFT JOIN albums a ON a.id = t.albumId WHERE t.id = ?",
    arrayOf(trackId),
  ).use { if (it.moveToFirst()) it.getString(0) else null }

  private fun loop() {
    while (true) {
      try {
        coversBackfill()
        val next = nextQueued()
        if (next == null) {
          blockedReason = null
          allowCellular = false
          DownloadService.stop(context)
          waitForWork(60_000)
          continue
        }
        val block = networkBlock()
        if (block != null) {
          if (blockedReason != block) {
            blockedReason = block
            changed(force = true)
          }
          waitForWork(30_000)
          continue
        }
        blockedReason = null
        work(next)
      } catch (_: Throwable) {
        waitForWork(5_000)
      }
    }
  }

  private fun work(key: String) {
    activeKey = key
    stopActive = false
    // Audio library parts: their own URL, and the collection's cover for the lock screen offline.
    val audio = key.startsWith("$KIND_AUDIO:")
    val audioCover = if (audio) coverOfDownload(key) else null
    try {
      for (trackId in missingTracks(key)) {
        if (stopActive || stateOf(key) != "queued" || networkBlock() != null) return
        try {
          downloadTrack(trackId, audio, audioCover)
        } catch (error: StoppedException) {
          return
        } catch (error: Exception) {
          val message = when {
            error is KageApi.NotSignedIn -> "Sign in again"
            error.message?.startsWith("HTTP") == true -> "Server error (${error.message})"
            else -> "Server unreachable"
          }
          db.writableDatabase.execSQL("UPDATE downloads SET state = 'failed', error = ? WHERE key = ?", arrayOf(message, key))
          return
        }
      }
      if (missingCount(key) == 0) db.writableDatabase.execSQL("UPDATE downloads SET state = 'done', error = NULL WHERE key = ?", arrayOf(key))
    } finally {
      activeKey = null
      activeBytes = 0L
      changed(force = true)
    }
  }

  private class StoppedException : IOException("stopped")

  private fun downloadTrack(trackId: String, audio: Boolean = false, audioCover: String? = null) {
    val server = EnginePrefs.serverUrl(context) ?: throw KageApi.NotSignedIn()
    val token = EnginePrefs.token(context) ?: throw KageApi.NotSignedIn()
    val part = File(dir, "$trackId.part")
    val target = File(dir, "$trackId.audio")
    // Original file (no bitrate): the server sends what the phone can play, transcoding only if it must.
    val path = if (audio) "/api/audio-library/parts/${android.net.Uri.encode(trackId)}/stream" else "/api/audio/${android.net.Uri.encode(trackId)}"
    val conn = URL("$server$path").openConnection() as HttpURLConnection
    try {
      conn.connectTimeout = 10_000
      conn.readTimeout = 30_000
      conn.setRequestProperty("Authorization", "Bearer $token")
      val code = conn.responseCode
      if (code == 401) throw KageApi.NotSignedIn()
      if (code !in 200..299) throw IOException("HTTP $code")
      activeBytes = 0L
      conn.inputStream.use { input ->
        part.outputStream().use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            if (stopActive) throw StoppedException()
            val n = input.read(buffer)
            if (n < 0) break
            output.write(buffer, 0, n)
            activeBytes += n
            changed(force = false)
          }
        }
      }
    } catch (error: Exception) {
      part.delete()
      throw error
    } finally {
      conn.disconnect()
    }
    if (!part.renameTo(target)) throw IOException("Couldn't save the file")
    db.writableDatabase.insertWithOnConflict("download_files", null, ContentValues().apply {
      put("trackId", trackId); put("path", target.path); put("size", target.length()); put("doneAt", System.currentTimeMillis())
    }, android.database.sqlite.SQLiteDatabase.CONFLICT_REPLACE)
    // Its cover too, for the lock screen / car offline (a failure is retried by coversBackfill).
    if (!ArtworkProvider.keep(context, if (audio) audioCover else coverPathOf(trackId))) coversKept = false
    activeBytes = 0L
    changed(force = true)
  }

  /** Why queued downloads can't run right now ("waitingWifi" / "waitingNetwork"), or null. */
  private fun networkBlock(): String? {
    if (EnginePrefs.offlineMode(context)) return "waitingNetwork"
    val cm = context.getSystemService(ConnectivityManager::class.java) ?: return null
    val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return "waitingNetwork"
    if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return "waitingNetwork"
    val unmetered = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
    if (!unmetered && EnginePrefs.wifiOnly(context) && !allowCellular) return "waitingWifi"
    return null
  }

  // ---------- helpers ----------

  private fun coverOfDownload(key: String): String? =
    db.readableDatabase.rawQuery("SELECT coverUrl FROM downloads WHERE key = ?", arrayOf(key)).use { if (it.moveToFirst()) it.getString(0) else null }

  private fun refreshItems(key: String, kind: String, refId: String) {
    // Audio collections list their parts when they're added (enqueueAudio), not from the catalogue.
    if (kind == KIND_AUDIO) return
    val ids = db.trackIdsFor(kind, refId)
    if (ids.isEmpty() && kind == "album") return
    val w = db.writableDatabase
    w.delete("download_items", "downloadKey = ?", arrayOf(key))
    ids.forEachIndexed { i, id ->
      w.insert("download_items", null, ContentValues().apply { put("downloadKey", key); put("trackId", id); put("pos", i) })
    }
  }

  private fun nextQueued(): String? = db.readableDatabase.rawQuery(
    """SELECT d.key FROM downloads d WHERE d.state = 'queued'
         AND EXISTS (SELECT 1 FROM download_items i WHERE i.downloadKey = d.key
                       AND NOT EXISTS (SELECT 1 FROM download_files f WHERE f.trackId = i.trackId))
       ORDER BY d.addedAt LIMIT 1""",
    null,
  ).use { if (it.moveToFirst()) it.getString(0) else null }

  private fun missingTracks(key: String): List<String> = db.readableDatabase.rawQuery(
    """SELECT i.trackId FROM download_items i WHERE i.downloadKey = ?
         AND NOT EXISTS (SELECT 1 FROM download_files f WHERE f.trackId = i.trackId) ORDER BY i.pos""",
    arrayOf(key),
  ).use { c -> generateSequence { if (c.moveToNext()) c.getString(0) else null }.toList() }

  private fun missingCount(key: String): Int = missingTracks(key).size

  private fun stateOf(key: String): String? =
    db.readableDatabase.rawQuery("SELECT state FROM downloads WHERE key = ?", arrayOf(key)).use { if (it.moveToFirst()) it.getString(0) else null }

  private fun setState(key: String, state: String, clearError: Boolean = false) {
    db.writableDatabase.execSQL(
      if (clearError) "UPDATE downloads SET state = ?, error = NULL WHERE key = ?" else "UPDATE downloads SET state = ? WHERE key = ?",
      arrayOf(state, key),
    )
    if (state != "queued" && activeKey == key) stopActive = true
    if (state == "queued") DownloadService.start(context)
    changed(force = true)
    wake()
  }

  private fun deleteOrphans() {
    val orphans = db.readableDatabase.rawQuery(
      "SELECT trackId, path FROM download_files f WHERE NOT EXISTS (SELECT 1 FROM download_items i WHERE i.trackId = f.trackId)",
      null,
    ).use { c -> generateSequence { if (c.moveToNext()) Pair(c.getString(0), c.getString(1)) else null }.toList() }
    for ((trackId, path) in orphans) {
      File(path).delete()
      db.writableDatabase.delete("download_files", "trackId = ?", arrayOf(trackId))
    }
  }

  private fun changed(force: Boolean) {
    val now = System.currentTimeMillis()
    if (!force && now - lastNotify < 400) return
    lastNotify = now
    DownloadService.update(context, list())
    onUpdate?.invoke()
  }

  private fun wake() = synchronized(lock) { lock.notifyAll() }

  private fun waitForWork(ms: Long) = synchronized(lock) { lock.wait(ms) }

  companion object {
    const val KIND_AUDIO = "audio"

    @Volatile private var instance: DownloadEngine? = null

    fun get(context: Context): DownloadEngine = instance ?: synchronized(this) {
      instance ?: DownloadEngine(context.applicationContext).also { instance = it }
    }
  }
}
