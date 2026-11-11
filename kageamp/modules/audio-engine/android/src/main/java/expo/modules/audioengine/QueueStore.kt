package expo.modules.audioengine

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/**
 * The queue on disk, so playback resumes after the app or service is killed (and so System UI's
 * "resume" card and a Bluetooth play press can restart the last queue).
 */
internal class QueueStore(context: Context) {
  data class Snapshot(
    val items: List<EngineTrack>,
    val index: Int,
    val positionMs: Long,
    val shuffle: Boolean,
    val repeatMode: Int,
    /** Opaque JSON from the UI: what the queue is "playing from" (album, playlist, station…). */
    val source: String?,
  )

  private val file = File(context.filesDir, "kageamp-queue.json")
  private val writer = Executors.newSingleThreadExecutor()

  fun save(snapshot: Snapshot) {
    // Build the JSON on the caller's thread (consistent snapshot), write it in the background.
    val json = JSONObject()
      .put("index", snapshot.index)
      .put("positionMs", snapshot.positionMs)
      .put("shuffle", snapshot.shuffle)
      .put("repeatMode", snapshot.repeatMode)
      .put("source", snapshot.source)
      .put("items", JSONArray().apply { snapshot.items.forEach { put(it.toJson()) } })
      .toString()
    writer.execute {
      try {
        val tmp = File(file.parentFile, "${file.name}.tmp")
        tmp.writeText(json)
        tmp.renameTo(file)
      } catch (_: Exception) {
        /* best effort */
      }
    }
  }

  fun load(): Snapshot? = try {
    if (!file.exists()) {
      null
    } else {
      val json = JSONObject(file.readText())
      val array = json.getJSONArray("items")
      val items = (0 until array.length()).map { EngineTrack.fromJson(array.getJSONObject(it)) }
      if (items.isEmpty()) {
        null
      } else {
        Snapshot(
          items = items,
          index = json.optInt("index", 0).coerceIn(0, items.size - 1),
          positionMs = json.optLong("positionMs", 0L).coerceAtLeast(0L),
          shuffle = json.optBoolean("shuffle", false),
          repeatMode = json.optInt("repeatMode", 0),
          source = json.optStringOrNull("source"),
        )
      }
    }
  } catch (_: Exception) {
    null
  }

  fun clear() {
    writer.execute { file.delete() }
  }
}
