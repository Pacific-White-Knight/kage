package expo.modules.audioengine

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.FileNotFoundException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

/**
 * Serves album covers as `content://<package>.artwork/cover?p=<server path>&w=<px>`.
 *
 * Android Auto and System UI load artwork themselves and can't send the Bearer token the
 * server's image routes need, so this provider fetches the cover with the token, caches it on
 * disk and hands out a read-only file. Only `/api/images/` paths are served.
 */
class ArtworkProvider : ContentProvider() {
  override fun onCreate(): Boolean = true

  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
    val ctx = context ?: throw FileNotFoundException("no context")
    val path = uri.getQueryParameter("p") ?: throw FileNotFoundException("missing p")
    if (!path.startsWith("/api/images/")) throw FileNotFoundException("not an image path")
    val width = uri.getQueryParameter("w")?.toIntOrNull()?.coerceIn(64, 1024) ?: SIZE_PLAYER
    val file = cached(ctx, path, width)
    return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
  }

  override fun getType(uri: Uri): String = "image/jpeg"

  override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null

  override fun insert(uri: Uri, values: ContentValues?): Uri? = null

  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

  override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0

  companion object {
    const val SIZE_PLAYER = 640
    const val SIZE_TILE = 320
    private const val MAX_CACHE_FILES = 600

    fun authority(context: Context) = "${context.packageName}.artwork"

    fun coverUri(context: Context, coverPath: String?, width: Int): Uri? {
      if (coverPath.isNullOrEmpty()) return null
      return Uri.Builder()
        .scheme("content")
        .authority(authority(context))
        .path("cover")
        .appendQueryParameter("p", coverPath)
        .appendQueryParameter("w", width.toString())
        .build()
    }

    /** Per-cover locks: two requests for the same cover share one download, others don't wait. */
    private val locks = ConcurrentHashMap<String, Any>()

    /** Covers that just failed, and when the server last couldn't be reached: don't retry yet. */
    private val failedUntil = ConcurrentHashMap<String, Long>()

    @Volatile
    private var serverDownUntil = 0L

    private const val RETRY_COVER_MS = 60_000L
    private const val RETRY_SERVER_MS = 30_000L

    /** Covers of downloaded tracks: kept with the downloads, never trimmed (works offline). */
    private fun keptDir(context: Context) = File(context.filesDir, "artwork-kept").apply { mkdirs() }

    private fun cacheDir(context: Context) = File(context.cacheDir, "artwork").apply { mkdirs() }

    private fun fileName(path: String, width: Int) = "${sha1("$path|$width")}.jpg"

    /**
     * The cover from disk, or from the server if allowed and reachable.
     *
     * System UI (lock screen, the media player at the top of the screen), Bluetooth and Android
     * Auto read covers through here and wait for the answer before showing the track. This used
     * to be one lock around a fetch with 10 s + 15 s timeouts, with no offline check: on mobile
     * data without the server (offline mode, downloaded tracks), every cover request queued for a
     * 10 s connect timeout (80 s seen), so the lock-screen player didn't appear or update. Now:
     * kept / cached files first, offline mode never fetches, short timeouts, and failures are
     * remembered so the next request fails at once.
     */
    private fun cached(context: Context, path: String, width: Int): File {
      val name = fileName(path, width)
      File(keptDir(context), name).let { if (it.length() > 0) return it }
      val file = File(cacheDir(context), name)
      if (file.length() > 0) return file
      if (EnginePrefs.offlineMode(context)) throw FileNotFoundException("offline mode")
      val now = System.currentTimeMillis()
      if (now < serverDownUntil || now < (failedUntil[name] ?: 0L)) throw FileNotFoundException("server unreachable, not retrying yet")
      synchronized(locks.getOrPut(name) { Any() }) {
        if (file.length() > 0) return file
        fetch(context, path, width, file)
      }
      trim(cacheDir(context))
      return file
    }

    private fun fetch(context: Context, path: String, width: Int, target: File) {
      val server = EnginePrefs.serverUrl(context) ?: throw FileNotFoundException("not signed in")
      val sep = if (path.contains('?')) '&' else '?'
      val conn = URL("$server$path${sep}w=$width").openConnection() as HttpURLConnection
      try {
        conn.connectTimeout = 4_000
        conn.readTimeout = 8_000
        EnginePrefs.token(context)?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
        if (conn.responseCode !in 200..299) throw FileNotFoundException("cover HTTP ${conn.responseCode}")
        val tmp = File(target.parentFile, "${target.name}.${Thread.currentThread().id}.tmp")
        conn.inputStream.use { input -> tmp.outputStream().use { input.copyTo(it) } }
        if (!tmp.renameTo(target)) {
          tmp.delete()
          throw FileNotFoundException("cache write failed")
        }
      } catch (error: Exception) {
        val now = System.currentTimeMillis()
        failedUntil[target.name] = now + RETRY_COVER_MS
        // Couldn't reach the server at all: every other cover would wait for the same timeout.
        if (error is java.net.SocketTimeoutException || error is java.net.ConnectException || error is java.net.UnknownHostException ||
          error is java.net.NoRouteToHostException
        ) {
          serverDownUntil = now + RETRY_SERVER_MS
        }
        throw if (error is FileNotFoundException) error else FileNotFoundException("cover fetch failed: ${error.message}")
      } finally {
        conn.disconnect()
      }
    }

    /**
     * Keeps a downloaded track's cover (player and tile sizes) next to the downloads, so the lock
     * screen, Bluetooth and the car have it offline. Network work: call off the main thread.
     * Returns false if it couldn't be fetched (it's tried again on the next backfill).
     */
    fun keep(context: Context, coverPath: String?): Boolean {
      if (coverPath.isNullOrEmpty() || !coverPath.startsWith("/api/images/")) return true
      var ok = true
      for (width in intArrayOf(SIZE_PLAYER, SIZE_TILE)) {
        val name = fileName(coverPath, width)
        val kept = File(keptDir(context), name)
        if (kept.length() > 0) continue
        val cachedFile = File(cacheDir(context), name)
        try {
          synchronized(locks.getOrPut(name) { Any() }) {
            if (cachedFile.length() > 0) cachedFile.copyTo(kept, overwrite = true)
            else fetch(context, coverPath, width, kept)
          }
        } catch (_: Exception) {
          ok = false
        }
      }
      return ok
    }

    private fun trim(dir: File) {
      val files = dir.listFiles { f -> f.name.endsWith(".jpg") } ?: return
      if (files.size <= MAX_CACHE_FILES) return
      files.sortedBy { it.lastModified() }.take(files.size - MAX_CACHE_FILES).forEach { it.delete() }
    }

    private fun sha1(text: String): String =
      MessageDigest.getInstance("SHA-1").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
  }
}
