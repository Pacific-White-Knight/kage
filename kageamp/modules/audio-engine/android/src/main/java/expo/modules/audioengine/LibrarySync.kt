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
      val plays = playCountsSync(context, db)
      if (code == 304 || body == null) {
        db.markSynced()
        if (plays) onChanged?.invoke()
        Result(plays, db.version(), null)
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

  /**
   * Play counts ("Most played") come from their own endpoint, so listening doesn't change the
   * catalogue's version. True when they changed. An older server without it: no counts, no error.
   */
  private fun playCountsSync(context: Context, db: LibraryDb): Boolean = try {
    val (code, body, etag) = KageApi(context).getIfChanged("/api/music/play-counts", db.playCountsVersion())
    if (code == 304 || body == null) {
      false
    } else {
      db.replacePlayCounts(JSONObject(body), etag)
      true
    }
  } catch (error: KageApi.NotSignedIn) {
    throw error
  } catch (_: Exception) {
    false
  }

  /** Sync when the copy is older than [maxAgeMs] (service start, Android Auto). */
  fun syncIfStale(context: Context, maxAgeMs: Long) {
    if (System.currentTimeMillis() - LibraryDb.get(context).syncedAt() > maxAgeMs) sync(context)
  }
}
