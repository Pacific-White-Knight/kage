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

    @Synchronized
    private fun cached(context: Context, path: String, width: Int): File {
      val dir = File(context.cacheDir, "artwork").apply { mkdirs() }
      val file = File(dir, "${sha1("$path|$width")}.jpg")
      if (file.exists() && file.length() > 0) return file
      val server = EnginePrefs.serverUrl(context) ?: throw FileNotFoundException("not signed in")
      val sep = if (path.contains('?')) '&' else '?'
      val conn = URL("$server$path${sep}w=$width").openConnection() as HttpURLConnection
      try {
        conn.connectTimeout = 10_000
        conn.readTimeout = 15_000
        EnginePrefs.token(context)?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
        if (conn.responseCode !in 200..299) throw FileNotFoundException("cover HTTP ${conn.responseCode}")
        val tmp = File(dir, "${file.name}.tmp")
        conn.inputStream.use { input -> tmp.outputStream().use { input.copyTo(it) } }
        if (!tmp.renameTo(file)) throw FileNotFoundException("cache write failed")
      } catch (error: FileNotFoundException) {
        throw error
      } catch (error: Exception) {
        throw FileNotFoundException("cover fetch failed: ${error.message}")
      } finally {
        conn.disconnect()
      }
      trim(dir)
      return file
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
