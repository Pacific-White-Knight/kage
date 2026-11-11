package expo.modules.audioengine

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest

/**
 * Minimal native client for the server's music API, used where React isn't running: Android Auto
 * browsing, Auto/Bluetooth-started playback, likes from the car and play reporting.
 * Blocking; call off the main thread.
 *
 * GETs are cached on disk: when the server can't be reached (weak signal in the car), the last
 * good answer is returned instead of an error, so browsing keeps working.
 */
internal class KageApi(private val context: Context) {
  class NotSignedIn : IOException("Sign in on your phone")

  /** Network first, then the disk cache. Throws when neither is available. */
  fun get(path: String): String {
    val file = cacheFile(path)
    return try {
      request("GET", path, null).also { body ->
        try {
          file.parentFile?.mkdirs()
          file.writeText(body)
        } catch (_: Exception) {
          /* cache is best effort */
        }
      }
    } catch (error: NotSignedIn) {
      throw error
    } catch (error: IOException) {
      if (file.exists()) file.readText() else throw error
    }
  }

  fun getObject(path: String) = JSONObject(get(path))

  fun getArray(path: String) = JSONArray(get(path))

  /** GET with If-None-Match: (304, null) when unchanged, else (200, body, etag). Not cached. */
  fun getIfChanged(path: String, etag: String?): Triple<Int, String?, String?> {
    val server = EnginePrefs.serverUrl(context)
    val token = EnginePrefs.token(context)
    if (server.isNullOrEmpty() || token.isNullOrEmpty()) throw NotSignedIn()
    val conn = URL("$server$path").openConnection() as HttpURLConnection
    try {
      conn.connectTimeout = 8_000
      conn.readTimeout = 60_000
      conn.setRequestProperty("Accept", "application/json")
      conn.setRequestProperty("Authorization", "Bearer $token")
      if (etag != null) conn.setRequestProperty("If-None-Match", "\"$etag\"")
      val code = conn.responseCode
      if (code == 401) throw NotSignedIn()
      if (code == 304) return Triple(304, null, etag)
      if (code !in 200..299) throw IOException("HTTP $code for $path")
      val body = conn.inputStream.bufferedReader().use { it.readText() }
      return Triple(code, body, conn.getHeaderField("ETag")?.trim('"'))
    } finally {
      conn.disconnect()
    }
  }

  fun post(path: String, body: JSONObject): String = request("POST", path, body.toString())

  fun put(path: String, body: JSONObject): String = request("PUT", path, body.toString())

  private fun request(method: String, path: String, body: String?): String {
    val server = EnginePrefs.serverUrl(context)
    val token = EnginePrefs.token(context)
    if (server.isNullOrEmpty() || token.isNullOrEmpty()) throw NotSignedIn()
    val conn = URL("$server$path").openConnection() as HttpURLConnection
    try {
      conn.requestMethod = method
      conn.connectTimeout = 6_000
      conn.readTimeout = 15_000
      conn.setRequestProperty("Accept", "application/json")
      conn.setRequestProperty("Authorization", "Bearer $token")
      if (body != null) {
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/json")
        conn.outputStream.use { it.write(body.toByteArray()) }
      }
      val code = conn.responseCode
      if (code == 401) throw NotSignedIn()
      if (code !in 200..299) throw IOException("HTTP $code for $path")
      return conn.inputStream.bufferedReader().use { it.readText() }
    } finally {
      conn.disconnect()
    }
  }

  private fun cacheFile(path: String): File {
    val key = MessageDigest.getInstance("SHA-1").digest(path.toByteArray()).joinToString("") { "%02x".format(it) }
    return File(File(context.cacheDir, "api"), "$key.json")
  }

  companion object {
    fun enc(value: String): String = URLEncoder.encode(value, "UTF-8")
  }
}
