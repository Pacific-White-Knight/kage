package expo.modules.audioengine

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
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
  @Field val url: String = ""
  @Field val title: String = ""
  @Field val artist: String? = null
  @Field val album: String? = null
  @Field val albumId: String? = null
  @Field val artworkUrl: String? = null
  @Field val durationMs: Double? = null
}

/**
 * JS-facing control surface. It never owns playback: it is a MediaController for
 * [PlaybackService], so playback carries on when the JS runtime is paused or gone.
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
        )
      ) {
        sendEvent(EVENT_STATE, stateMap(player))
        handler.removeCallbacks(progressTick)
        if (player.isPlaying) handler.post(progressTick)
      }
      if (events.containsAny(Player.EVENT_MEDIA_ITEM_TRANSITION, Player.EVENT_TIMELINE_CHANGED)) {
        sendEvent(EVENT_TRACK, stateMap(player))
      }
    }

    override fun onPlayerError(error: PlaybackException) {
      sendEvent(EVENT_ERROR, mapOf("code" to error.errorCodeName, "message" to (error.message ?: error.errorCodeName)))
    }
  }

  override fun definition() = ModuleDefinition {
    Name("AudioEngine")

    Events(EVENT_STATE, EVENT_TRACK, EVENT_PROGRESS, EVENT_ERROR)

    OnDestroy {
      handler.removeCallbacksAndMessages(null)
      controller?.removeListener(listener)
      controllerFuture?.let { MediaController.releaseFuture(it) }
      controller = null
      controllerFuture = null
    }

    /** Server + token for the service's HTTP requests (also used later by Android Auto). */
    AsyncFunction("configure") { serverUrl: String?, token: String? ->
      EnginePrefs.save(context, serverUrl, token)
    }

    /** Replaces the queue in one step (never stop/clear first), so the session never goes idle. */
    AsyncFunction("setQueue") { items: List<QueueItem>, startIndex: Int, startPositionMs: Double, play: Boolean, promise: Promise ->
      withController(promise) { player ->
        val mediaItems = items.map { it.toMediaItem() }
        val index = startIndex.coerceIn(0, maxOf(0, mediaItems.size - 1))
        player.setMediaItems(mediaItems, index, startPositionMs.toLong().coerceAtLeast(0))
        player.prepare()
        player.playWhenReady = play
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
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("skipToIndex") { index: Int, promise: Promise ->
      withController(promise) { player ->
        if (index in 0 until player.mediaItemCount) player.seekTo(index, 0)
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

    AsyncFunction("getQueue") { promise: Promise ->
      withController(promise) { player ->
        promise.resolve((0 until player.mediaItemCount).map { itemMap(player.getMediaItemAt(it)) })
      }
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
        if (connected.isPlaying) handler.post(progressTick)
      }
      runGuarded(promise) { block(connected) }
    }, ContextCompat.getMainExecutor(ctx))
  }

  private fun runGuarded(promise: Promise, block: () -> Unit) {
    try {
      block()
    } catch (error: Exception) {
      promise.reject("ERR_ENGINE", error.message ?: "Playback command failed", error)
    }
  }

  private fun QueueItem.toMediaItem(): MediaItem {
    val uri = Uri.parse(url)
    val metadata = MediaMetadata.Builder()
      .setTitle(title)
      .setArtist(artist)
      .setAlbumTitle(album)
      .setArtworkUri(artworkUrl?.let { Uri.parse(it) })
      .setDurationMs(durationMs?.toLong())
      .setIsBrowsable(false)
      .setIsPlayable(true)
      .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
      .setExtras(android.os.Bundle().apply { putString(EXTRA_ALBUM_ID, albumId) })
      .build()
    return MediaItem.Builder()
      .setMediaId(id)
      .setUri(uri)
      // The URI itself is stripped on the way to the session; PlaybackService restores it from here.
      .setRequestMetadata(MediaItem.RequestMetadata.Builder().setMediaUri(uri).build())
      .setMediaMetadata(metadata)
      .build()
  }

  private fun itemMap(item: MediaItem): Map<String, Any?> {
    val meta = item.mediaMetadata
    return mapOf(
      "id" to item.mediaId,
      "title" to meta.title?.toString(),
      "artist" to meta.artist?.toString(),
      "album" to meta.albumTitle?.toString(),
      "albumId" to meta.extras?.getString(EXTRA_ALBUM_ID),
      "artworkUrl" to meta.artworkUri?.toString(),
      "durationMs" to meta.durationMs?.toDouble(),
    )
  }

  private fun progressMap(player: Player): Map<String, Any?> = mapOf(
    "positionMs" to player.currentPosition.toDouble(),
    "bufferedMs" to player.bufferedPosition.toDouble(),
    "durationMs" to player.duration.takeIf { it != C.TIME_UNSET }?.toDouble(),
  )

  private fun stateMap(player: Player): Map<String, Any?> = progressMap(player) + mapOf(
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
    "track" to player.currentMediaItem?.let { itemMap(it) },
  )

  companion object {
    private const val EVENT_STATE = "onState"
    private const val EVENT_TRACK = "onTrack"
    private const val EVENT_PROGRESS = "onProgress"
    private const val EVENT_ERROR = "onError"
    private const val EXTRA_ALBUM_ID = "albumId"
    private const val PROGRESS_INTERVAL_MS = 1000L
  }
}
