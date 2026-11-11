package expo.modules.audioengine

import android.content.Context
import android.os.SystemClock
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors

/**
 * Counts how long each track actually plays and reports listens to `POST /api/music/plays`
 * (feeds Jump back in, Popular, Rediscover). Runs in the service, so plays from the lock screen,
 * Bluetooth or Android Auto count too. Unsent reports are kept and retried.
 */
internal class PlayReporter(private val context: Context) : Player.Listener {
  private val sender = Executors.newSingleThreadExecutor()
  private val api = KageApi(context)

  private var trackId: String? = null
  private var startedAt: Long? = null
  private var playedMs = 0L
  private var playingSince = 0L

  override fun onIsPlayingChanged(isPlaying: Boolean) {
    if (isPlaying) {
      playingSince = SystemClock.elapsedRealtime()
    } else {
      accumulate()
    }
  }

  override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
    // The previous track reached its end only on an automatic transition (or a repeat-one loop).
    val completed = reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO || reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT
    finish(completed)
    begin(mediaItem)
  }

  override fun onPlaybackStateChanged(playbackState: Int) {
    if (playbackState == Player.STATE_ENDED) finish(true)
  }

  /** Called when the service shuts down. */
  fun close() {
    finish(false)
  }

  fun start(player: Player) {
    begin(player.currentMediaItem)
    if (player.isPlaying) playingSince = SystemClock.elapsedRealtime()
    flush()
  }

  private fun begin(item: MediaItem?) {
    // Audio library parts (audiobooks, radio) aren't music listens; AudioProgress saves those.
    trackId = item?.let { EngineTrack.fromMediaItem(it) }?.takeIf { !it.isAudio }?.id
    startedAt = null
    playedMs = 0L
    playingSince = 0L
  }

  private fun accumulate() {
    if (playingSince > 0) {
      if (startedAt == null) startedAt = System.currentTimeMillis() - (SystemClock.elapsedRealtime() - playingSince)
      playedMs += SystemClock.elapsedRealtime() - playingSince
      playingSince = 0L
    }
  }

  private fun finish(completed: Boolean) {
    val wasPlaying = playingSince > 0
    accumulate()
    val id = trackId
    val seconds = playedMs / 1000.0
    if (id != null && (seconds >= MIN_SECONDS || (completed && seconds > 0))) {
      enqueue(JSONObject()
        .put("trackId", id)
        .put("playedAt", iso(startedAt ?: System.currentTimeMillis()))
        .put("playedSeconds", seconds)
        .put("completed", completed))
    }
    trackId = null
    playedMs = 0L
    startedAt = null
    if (wasPlaying) playingSince = SystemClock.elapsedRealtime()
  }

  @Synchronized
  private fun enqueue(play: JSONObject) {
    val pending = try {
      JSONArray(EnginePrefs.pendingPlays(context) ?: "[]")
    } catch (_: Exception) {
      JSONArray()
    }
    pending.put(play)
    // Keep the newest MAX_PENDING if the server has been unreachable for a long time.
    val trimmed = JSONArray()
    val start = maxOf(0, pending.length() - MAX_PENDING)
    for (i in start until pending.length()) trimmed.put(pending.get(i))
    EnginePrefs.setPendingPlays(context, trimmed.toString())
    flush()
  }

  fun flush() {
    sender.execute {
      val batch = synchronized(this) { EnginePrefs.pendingPlays(context) } ?: return@execute
      val plays = try {
        JSONArray(batch)
      } catch (_: Exception) {
        JSONArray()
      }
      if (plays.length() == 0) return@execute
      try {
        api.post("/api/music/plays", JSONObject().put("plays", plays))
        synchronized(this) {
          // Drop what was sent; keep anything queued meanwhile.
          val now = try {
            JSONArray(EnginePrefs.pendingPlays(context) ?: "[]")
          } catch (_: Exception) {
            JSONArray()
          }
          val rest = JSONArray()
          for (i in plays.length() until now.length()) rest.put(now.get(i))
          EnginePrefs.setPendingPlays(context, if (rest.length() == 0) null else rest.toString())
        }
      } catch (_: Exception) {
        /* offline or signed out: retried on the next play or service start */
      }
    }
  }

  private fun iso(millis: Long): String =
    SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(millis))

  companion object {
    private const val MIN_SECONDS = 30.0
    private const val MAX_PENDING = 500
  }
}
