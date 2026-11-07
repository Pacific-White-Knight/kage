package expo.modules.audioengine

import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/** One queue entry as sent from JS. */
class QueueItem : Record {
  @Field val id: String = ""
  @Field val title: String = ""
  @Field val artist: String? = null
  @Field val album: String? = null
  @Field val albumId: String? = null
  @Field val artistId: String? = null
  /** Server-relative cover URL; the engine serves it to the system through ArtworkProvider. */
  @Field val coverPath: String? = null
  @Field val durationMs: Double? = null

  internal fun toTrack(pos: Double) = EngineTrack(
    id = id,
    title = title,
    artist = artist,
    album = album,
    albumId = albumId,
    artistId = artistId,
    coverPath = coverPath,
    durationMs = durationMs?.toLong(),
    pos = pos,
  )
}

/**
 * JS-facing control surface. It never owns playback: it is a MediaController for
 * [PlaybackService] (plus direct calls for queue edits), so playback carries on when the JS
 * runtime is paused or gone.
 */
class AudioEngineModule : Module() {
  private var controllerFuture: ListenableFuture<MediaController>? = null
  private var controller: MediaController? = null
  private val handler = Handler(Looper.getMainLooper())

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val progressTick = object : Runnable {
    override fun run() {
      val player = controller ?: return
      sendEvent(EVENT_PROGRESS, progressMap(player))
      if (player.isPlaying) handler.postDelayed(this, PROGRESS_INTERVAL_MS)
    }
  }

  private val listener = object : Player.Listener {
    override fun onEvents(player: Player, events: Player.Events) {
      if (events.containsAny(
          Player.EVENT_IS_PLAYING_CHANGED,
          Player.EVENT_PLAYBACK_STATE_CHANGED,
          Player.EVENT_PLAY_WHEN_READY_CHANGED,
          Player.EVENT_REPEAT_MODE_CHANGED,
        )
      ) {
        sendEvent(EVENT_STATE, stateMap(player))
        handler.removeCallbacks(progressTick)
        if (player.isPlaying) handler.post(progressTick)
      }
      if (events.containsAny(Player.EVENT_MEDIA_ITEM_TRANSITION, Player.EVENT_TIMELINE_CHANGED)) {
        sendEvent(EVENT_TRACK, stateMap(player))
      }
      if (events.contains(Player.EVENT_TIMELINE_CHANGED)) {
        sendEvent(EVENT_QUEUE, mapOf("length" to player.mediaItemCount))
      }
    }

    override fun onPlayerError(error: PlaybackException) {
      sendEvent(EVENT_ERROR, mapOf("code" to error.errorCodeName, "message" to (error.message ?: error.errorCodeName)))
    }
  }

  override fun definition() = ModuleDefinition {
    Name("AudioEngine")

    Events(EVENT_STATE, EVENT_TRACK, EVENT_PROGRESS, EVENT_ERROR, EVENT_QUEUE, EVENT_LIKE)

    OnDestroy {
      PlaybackService.likeListener = null
      handler.removeCallbacksAndMessages(null)
      controller?.removeListener(listener)
      controllerFuture?.let { MediaController.releaseFuture(it) }
      controller = null
      controllerFuture = null
    }

    /** Server + token for the service's own requests (streams, covers, Android Auto, play reports). */
    AsyncFunction("configure") { serverUrl: String?, token: String? ->
      EnginePrefs.save(context, serverUrl, token)
    }

    /** "original" or an MP3 bitrate ("320", "128"). Applies to tracks that start loading after this. */
    AsyncFunction("setQuality") { quality: String ->
      EnginePrefs.setQuality(context, quality)
    }

    AsyncFunction("getQuality") {
      EnginePrefs.quality(context)
    }

    /**
     * Replaces the queue in one step (never stop/clear first), so the session never goes idle.
     * startIndex -1 with shuffle picks a random first track. `source` is opaque JSON for the UI.
     */
    AsyncFunction("setQueue") { items: List<QueueItem>, startIndex: Int, startPositionMs: Double, play: Boolean, shuffle: Boolean, source: String?, promise: Promise ->
      withService(promise) { service, _ ->
        service.setQueue(items.mapIndexed { i, it -> it.toTrack(i.toDouble()) }, startIndex, startPositionMs.toLong(), play, shuffle, source)
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    /** The app liked/unliked a track: keeps the car / notification heart in step. */
    AsyncFunction("setLiked") { trackId: String, liked: Boolean, promise: Promise ->
      withService(promise) { service, _ ->
        service.setLiked(trackId, liked)
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("insertNext") { items: List<QueueItem>, promise: Promise ->
      withService(promise) { service, _ ->
        service.insertNext(items.map { it.toTrack(0.0) })
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("addToQueue") { items: List<QueueItem>, promise: Promise ->
      withService(promise) { service, _ ->
        service.append(items.map { it.toTrack(0.0) })
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("removeAt") { index: Int, promise: Promise ->
      withService(promise) { service, _ ->
        service.remove(index)
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("move") { from: Int, to: Int, promise: Promise ->
      withService(promise) { service, _ ->
        service.move(from, to)
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("clearUpcoming") { promise: Promise ->
      withService(promise) { service, _ ->
        service.clearUpcoming()
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setShuffle") { on: Boolean, promise: Promise ->
      withService(promise) { service, player ->
        service.setShuffle(on)
        sendEvent(EVENT_STATE, stateMap(player))
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    /** "off" | "all" | "one" */
    AsyncFunction("setRepeat") { mode: String, promise: Promise ->
      withService(promise) { service, _ ->
        service.setRepeat(
          when (mode) {
            "all" -> Player.REPEAT_MODE_ALL
            "one" -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
          },
        )
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("play") { promise: Promise ->
      withController(promise) { player ->
        if (player.playbackState == Player.STATE_IDLE) player.prepare()
        if (player.playbackState == Player.STATE_ENDED) player.seekTo(0, 0)
        player.play()
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("pause") { promise: Promise ->
      withController(promise) { player ->
        player.pause()
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("seekTo") { positionMs: Double, promise: Promise ->
      withController(promise) { player ->
        player.seekTo(positionMs.toLong().coerceAtLeast(0))
        sendEvent(EVENT_PROGRESS, progressMap(player))
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("skipToIndex") { index: Int, promise: Promise ->
      withController(promise) { player ->
        if (index in 0 until player.mediaItemCount) {
          if (player.playbackState == Player.STATE_IDLE) player.prepare()
          player.seekTo(index, 0)
          player.play()
        }
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("next") { promise: Promise ->
      withController(promise) { player ->
        if (player.hasNextMediaItem()) player.seekToNextMediaItem()
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    /** Restarts the track after a few seconds, like every music player; otherwise goes back one. */
    AsyncFunction("previous") { promise: Promise ->
      withController(promise) { player ->
        player.seekToPrevious()
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("getState") { promise: Promise ->
      withController(promise) { player -> promise.resolve(stateMap(player)) }
    }.runOnQueue(Queues.MAIN)

    /** The whole queue in play order; `index` in getState() is the current entry. */
    AsyncFunction("getQueue") { promise: Promise ->
      withService(promise) { service, _ -> promise.resolve(service.queue().map { it.toMap() }) }
    }.runOnQueue(Queues.MAIN)
  }

  /** Connects to the service on first use (this also starts it); later calls reuse the controller. */
  private fun withController(promise: Promise, block: (MediaController) -> Unit) {
    val ready = controller
    if (ready != null) {
      runGuarded(promise) { block(ready) }
      return
    }
    val ctx = context
    val future = controllerFuture ?: MediaController.Builder(
      ctx,
      SessionToken(ctx, ComponentName(ctx, PlaybackService::class.java)),
    ).buildAsync().also { controllerFuture = it }
    future.addListener({
      val connected = try {
        future.get()
      } catch (error: Exception) {
        controllerFuture = null
        promise.reject("ERR_ENGINE_CONNECT", "Could not connect to the playback service: ${error.message}", error)
        return@addListener
      }
      if (controller == null) {
        controller = connected
        connected.addListener(listener)
        // Hearts tapped in the car or notification: tell the UI so its Liked list refreshes.
        PlaybackService.likeListener = { trackId, liked -> sendEvent(EVENT_LIKE, mapOf("trackId" to trackId, "liked" to liked)) }
        if (connected.isPlaying) handler.post(progressTick)
      }
      runGuarded(promise) { block(connected) }
    }, ContextCompat.getMainExecutor(ctx))
  }

  /** Queue edits that Media3's Player API can't express go straight to the in-process service. */
  private fun withService(promise: Promise, block: (PlaybackService, MediaController) -> Unit) {
    withController(promise) { player ->
      val service = PlaybackService.current
      if (service == null) {
        promise.reject("ERR_ENGINE_SERVICE", "Playback service isn't running", null)
      } else {
        block(service, player)
      }
    }
  }

  private fun runGuarded(promise: Promise, block: () -> Unit) {
    try {
      block()
    } catch (error: Exception) {
      promise.reject("ERR_ENGINE", error.message ?: "Playback command failed", error)
    }
  }

  private fun progressMap(player: Player): Map<String, Any?> = mapOf(
    "positionMs" to player.currentPosition.toDouble(),
    "bufferedMs" to player.bufferedPosition.toDouble(),
    "durationMs" to player.duration.takeIf { it != C.TIME_UNSET }?.toDouble(),
  )

  private fun stateMap(player: Player): Map<String, Any?> {
    val service = PlaybackService.current
    return progressMap(player) + mapOf(
      "isPlaying" to player.isPlaying,
      "playWhenReady" to player.playWhenReady,
      "status" to when (player.playbackState) {
        Player.STATE_BUFFERING -> "buffering"
        Player.STATE_READY -> "ready"
        Player.STATE_ENDED -> "ended"
        else -> "idle"
      },
      "index" to player.currentMediaItemIndex,
      "queueLength" to player.mediaItemCount,
      "shuffle" to (service?.shuffle ?: false),
      "repeat" to when (player.repeatMode) {
        Player.REPEAT_MODE_ALL -> "all"
        Player.REPEAT_MODE_ONE -> "one"
        else -> "off"
      },
      "source" to service?.source,
      "track" to player.currentMediaItem?.let { EngineTrack.fromMediaItem(it).toMap() },
    )
  }

  companion object {
    private const val EVENT_STATE = "onState"
    private const val EVENT_TRACK = "onTrack"
    private const val EVENT_PROGRESS = "onProgress"
    private const val EVENT_ERROR = "onError"
    private const val EVENT_QUEUE = "onQueue"
    private const val EVENT_LIKE = "onLike"
    private const val PROGRESS_INTERVAL_MS = 1000L
  }
}
