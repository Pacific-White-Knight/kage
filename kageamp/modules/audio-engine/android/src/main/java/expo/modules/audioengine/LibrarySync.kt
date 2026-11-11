package expo.modules.audioengine

import android.content.Context
import org.json.JSONObject

/**
 * Keeps [LibraryDb] in step with the server: `GET /api/music/sync` with the last version as
 * If-None-Match (304 = nothing to do). Blocking; one sync at a time.
 */
internal object LibrarySync {
  data class Result(val changed: Boolean, val version: String?, val error: String?)

  private val lock = Any()

  /** Listener for "the library changed" (set by the React module). */
  @Volatile
  var onChanged: (() -> Unit)? = null

  fun sync(context: Context): Result = synchronized(lock) {
    val db = LibraryDb.get(context)
    try {
      val (code, body, etag) = KageApi(context).getIfChanged("/api/music/sync", db.version())
      if (code == 304 || body == null) {
        db.markSynced()
        Result(false, db.version(), null)
      } else {
        val json = JSONObject(body)
        if (!json.has("version") && etag != null) json.put("version", etag)
        db.replaceCatalogue(json)
        DownloadEngine.get(context).catalogueChanged()
        onChanged?.invoke()
        Result(true, json.optString("version"), null)
      }
    } catch (error: KageApi.NotSignedIn) {
      Result(false, db.version(), "signedOut")
    } catch (error: Exception) {
      Result(false, db.version(), error.message ?: "sync failed")
    }
  }

  /** Sync when the copy is older than [maxAgeMs] (service start, Android Auto). */
  fun syncIfStale(context: Context, maxAgeMs: Long) {
    if (System.currentTimeMillis() - LibraryDb.get(context).syncedAt() > maxAgeMs) sync(context)
  }
}
