package expo.modules.audioengine

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Where you are in each part of an Audio library collection (audiobook chapter, radio episode),
 * kept on the phone and sent to the server (`PUT /api/progress`, itemKind "audio").
 *
 * - Runs in the playback service, so the lock screen, Bluetooth and an app that's closed still
 *   save progress.
 * - Saved locally first: listening offline (downloads) counts, and is sent once the server can be
 *   reached (unsent entries are retried on every save and when the service starts).
 * - The UI merges these entries over the server's answer when they're newer, so a part you just
 *   listened to shows the right spot before the server has it.
 *
 * Played: at 95 % or the last 30 s, the same rule as the server.
 */
internal object AudioProgress {
  private const val FILE = "kageamp_audio_progress"
  private const val KEY = "entries"
  private const val MAX_ENTRIES = 3000
  private val sender = Executors.newSingleThreadExecutor()
  private val lock = Any()

  data class Entry(val positionS: Double, val durationS: Double, val watched: Boolean, val at: Long, val pending: Boolean)

  fun played(positionS: Double, durationS: Double): Boolean =
    durationS > 0 && (positionS / durationS >= 0.95 || durationS - positionS < 30)

  /** Saves a part's position (and marks it to send). [finished]: it played to the end. */
  fun record(context: Context, partId: String, positionS: Double, durationS: Double, finished: Boolean = false) {
    if (durationS <= 0) return
    val watched = finished || played(positionS, durationS)
    synchronized(lock) {
      val all = load(context)
      all[partId] = Entry(if (finished) durationS else positionS, durationS, watched, System.currentTimeMillis(), true)
      save(context, all)
    }
    flush(context)
  }

  /** Entries for these parts (JS merges them over the server's answer when newer). */
  fun get(context: Context, ids: List<String>): Map<String, Map<String, Any?>> = synchronized(lock) {
    val all = load(context)
    ids.mapNotNull { id ->
      all[id]?.let { e ->
        id to mapOf(
          "positionSeconds" to e.positionS,
          "durationSeconds" to e.durationS,
          "watched" to e.watched,
          "at" to e.at.toDouble(),
          "pending" to e.pending,
        )
      }
    }.toMap()
  }

  /** Sends unsent entries, oldest first; stops at the first failure (offline / signed out). */
  fun flush(context: Context) {
    val app = context.applicationContext
    sender.execute {
      val pending = synchronized(lock) { load(app).filter { it.value.pending }.toList().sortedBy { it.second.at } }
      if (pending.isEmpty() || EnginePrefs.offlineMode(app)) return@execute
      val api = KageApi(app)
      for ((id, e) in pending) {
        try {
          val body = JSONObject()
            .put("itemKind", "audio")
            .put("itemId", id)
            .put("positionSeconds", e.positionS)
            .put("durationSeconds", e.durationS)
          // Only a finished part says so outright; otherwise the server applies the same rule.
          if (e.watched) body.put("watched", true)
          api.put("/api/progress", body)
          synchronized(lock) {
            val all = load(app)
            // Unchanged since it was read: mark sent (a newer position stays pending).
            if (all[id]?.at == e.at) {
              all[id] = e.copy(pending = false)
              save(app, all)
            }
          }
        } catch (_: Exception) {
          return@execute
        }
      }
    }
  }

  private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

  private fun load(context: Context): MutableMap<String, Entry> {
    val raw = prefs(context).getString(KEY, null) ?: return mutableMapOf()
    return try {
      val json = JSONObject(raw)
      val out = mutableMapOf<String, Entry>()
      for (id in json.keys()) {
        val o = json.getJSONObject(id)
        out[id] = Entry(o.optDouble("p", 0.0), o.optDouble("d", 0.0), o.optBoolean("w"), o.optLong("at"), o.optBoolean("s"))
      }
      out
    } catch (_: Exception) {
      mutableMapOf()
    }
  }

  private fun save(context: Context, all: MutableMap<String, Entry>) {
    // Oldest sent entries go first once there are too many.
    if (all.size > MAX_ENTRIES) {
      all.entries.filter { !it.value.pending }.sortedBy { it.value.at }.take(all.size - MAX_ENTRIES).forEach { all.remove(it.key) }
    }
    val json = JSONObject()
    for ((id, e) in all) {
      json.put(id, JSONObject().put("p", e.positionS).put("d", e.durationS).put("w", e.watched).put("at", e.at).put("s", e.pending))
    }
    prefs(context).edit().putString(KEY, json.toString()).apply()
  }
}

/**
 * Feeds [AudioProgress] from the player: every few seconds while an audio part plays, on pause,
 * when you skip away from a part, and when a part plays to its end.
 */
internal class AudioProgressReporter(private val context: Context) : Player.Listener {
  private val handler = Handler(Looper.getMainLooper())
  private var player: Player? = null

  /** The audio part playing and where it was at the last tick (to save it when we move away). */
  private var partId: String? = null
  private var lastPositionS = 0.0
  private var lastDurationS = 0.0

  private val tick = object : Runnable {
    override fun run() {
      val p = player ?: return
      sample(p)
      if (p.isPlaying) {
        if (lastPositionS >= MIN_SECONDS) partId?.let { AudioProgress.record(context, it, lastPositionS, lastDurationS) }
        handler.postDelayed(this, SAVE_EVERY_MS)
      }
    }
  }

  fun start(player: Player) {
    this.player = player
    begin(player.currentMediaItem)
    sample(player)
    AudioProgress.flush(context)
    if (player.isPlaying) handler.postDelayed(tick, SAVE_EVERY_MS)
  }

  fun close() {
    handler.removeCallbacksAndMessages(null)
    player?.let { sample(it) }
    saveCurrent()
  }

  override fun onIsPlayingChanged(isPlaying: Boolean) {
    handler.removeCallbacks(tick)
    val p = player ?: return
    sample(p)
    if (isPlaying) handler.postDelayed(tick, SAVE_EVERY_MS) else saveCurrent()
  }

  override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
    val previous = partId
    // Played through into the next part: the previous one is finished.
    if (previous != null && reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
      AudioProgress.record(context, previous, lastDurationS, lastDurationS, finished = true)
    } else {
      saveCurrent()
    }
    begin(mediaItem)
  }

  override fun onPlaybackStateChanged(playbackState: Int) {
    if (playbackState == Player.STATE_ENDED) {
      partId?.let { AudioProgress.record(context, it, lastDurationS, lastDurationS, finished = true) }
    }
  }

  override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
    // A seek inside the part: remember the new spot right away.
    if (reason == Player.DISCONTINUITY_REASON_SEEK && oldPosition.mediaItemIndex == newPosition.mediaItemIndex) {
      player?.let { sample(it) }
      saveCurrent()
    }
  }

  private fun begin(item: MediaItem?) {
    val track = item?.let { EngineTrack.fromMediaItem(it) }
    partId = track?.takeIf { it.isAudio }?.id
    lastPositionS = 0.0
    lastDurationS = (track?.durationMs ?: 0L) / 1000.0
  }

  private fun sample(p: Player) {
    if (partId == null) return
    val item = p.currentMediaItem ?: return
    if (EngineTrack.fromMediaItem(item).id != partId) return
    lastPositionS = p.currentPosition / 1000.0
    val duration = p.duration
    if (duration != C.TIME_UNSET && duration > 0) lastDurationS = duration / 1000.0
  }

  private fun saveCurrent() {
    val id = partId ?: return
    if (lastPositionS >= MIN_SECONDS && lastDurationS > 0) AudioProgress.record(context, id, lastPositionS, lastDurationS)
  }

  companion object {
    private const val SAVE_EVERY_MS = 15_000L
    /** Pressing play by mistake doesn't mark a part started. */
    private const val MIN_SECONDS = 5.0
  }
}
