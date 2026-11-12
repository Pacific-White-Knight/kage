package expo.modules.audioengine

import android.content.ComponentName
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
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

private fun Map<String, Any?>.str(key: String): String? = (this[key] as? String)?.takeIf { it.isNotEmpty() }
private fun Map<String, Any?>.int(key: String, fallback: Int): Int = (this[key] as? Number)?.toInt() ?: fallback
private fun Map<String, Any?>.bool(key: String): Boolean = this[key] as? Boolean ?: false
private fun Map<String, Any?>.boolOrNull(key: String): Boolean? = this[key] as? Boolean

/** The Tracks tab's filters from a JS query (liked, genre, ratings: [5, 4, 0…]). */
private fun Map<String, Any?>.trackFilter() = LibraryDb.TrackFilter(
  liked = bool("liked"),
  genre = str("genre"),
  ratings = (this["ratings"] as? List<*>)?.mapNotNull { (it as? Number)?.toInt() } ?: emptyList(),
)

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
  @Field val loudness: Double? = null
  @Field val peak: Double? = null
  /** "track" (music) or "audio" (a part of an Audio library collection). */
  @Field val kind: String? = null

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
    loudness = loudness,
    peak = peak,
    kind = if (kind == EngineTrack.KIND_AUDIO) EngineTrack.KIND_AUDIO else EngineTrack.KIND_TRACK,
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

    Events(EVENT_STATE, EVENT_TRACK, EVENT_PROGRESS, EVENT_ERROR, EVENT_QUEUE, EVENT_LIKE, EVENT_LIBRARY, EVENT_DOWNLOADS, EVENT_NETWORK, EVENT_SPECTRUM, EVENT_AUTOPLAY)

    OnCreate {
      val ctx = appContext.reactContext ?: return@OnCreate
      LibrarySync.onChanged = { sendEvent(EVENT_LIBRARY, mapOf("changed" to true)) }
      DownloadEngine.get(ctx).onUpdate = { sendEvent(EVENT_DOWNLOADS, mapOf("changed" to true)) }
      // Network changes (airplane mode, Wi-Fi lost / back) so the UI reacts at once.
      val cm = ctx.getSystemService(ConnectivityManager::class.java)
      val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = sendNetwork(cm)
        override fun onLost(network: Network) = sendNetwork(cm)
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = sendNetwork(cm)
      }
      try {
        cm?.registerDefaultNetworkCallback(callback)
        networkCallback = callback
      } catch (_: Exception) {
        /* no callback: the periodic health check still works */
      }
    }

    OnDestroy {
      PlaybackService.likeListener = null
      PlaybackService.autoplayListener = null
      PlaybackService.sleepListener = null
      LibrarySync.onChanged = null
      SpectrumTap.enabled = false
      SpectrumTap.listener = null
      networkCallback?.let { cb -> try { appContext.reactContext?.getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(cb) } catch (_: Exception) {} }
      networkCallback = null
      appContext.reactContext?.let { DownloadEngine.get(it).onUpdate = null }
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

    // ---------- the phone's library copy (LibraryDb), read off the main thread ----------

    /** Pull the catalogue from the server if it changed. {changed, version, error} */
    AsyncFunction("libSync") {
      val r = LibrarySync.sync(context)
      mapOf("changed" to r.changed, "version" to r.version, "error" to r.error)
    }

    AsyncFunction("libStatus") { LibraryDb.get(context).counts() }

    AsyncFunction("libAlbums") { o: Map<String, Any?> ->
      LibraryDb.get(context).albums(o.int("offset", 0), o.int("limit", 60), o.str("sort") ?: "title", o.str("q"), o.bool("downloadedOnly"), o.str("artistId"), o.boolOrNull("desc"))
    }

    AsyncFunction("libArtists") { o: Map<String, Any?> ->
      LibraryDb.get(context).artists(o.int("offset", 0), o.int("limit", 60), o.str("q"), o.bool("downloadedOnly"), o.str("sort"), o.boolOrNull("desc"))
    }

    AsyncFunction("libTracks") { o: Map<String, Any?> ->
      LibraryDb.get(context).tracks(
        o.int("offset", 0), o.int("limit", 100), o.str("q"), o.bool("downloadedOnly"), o.str("artistId"), o.str("sort"),
        o.boolOrNull("desc"), o.trackFilter(),
      )
    }

    /** Star counts and genres for the Tracks tab's chips, under the other filters. */
    AsyncFunction("libTrackFacets") { o: Map<String, Any?> -> LibraryDb.get(context).trackFacets(o.bool("downloadedOnly"), o.trackFilter()) }

    AsyncFunction("libAlbum") { id: String -> LibraryDb.get(context).album(id) }

    AsyncFunction("libArtist") { id: String -> LibraryDb.get(context).artist(id) }

    AsyncFunction("libPlaylists") { LibraryDb.get(context).playlists() }

    AsyncFunction("libPlaylist") { id: String -> LibraryDb.get(context).playlist(id) }

    // Playlist edits go to the server first (JS); these mirror its answer into the copy.
    AsyncFunction("libPlaylistPut") { id: String, name: String, description: String?, trackIds: List<String> ->
      LibraryDb.get(context).putPlaylist(id, name, description, trackIds)
      // A downloaded playlist fetches tracks it just gained.
      DownloadEngine.get(context).catalogueChanged()
    }

    AsyncFunction("libPlaylistDelete") { id: String ->
      LibraryDb.get(context).deletePlaylist(id)
      DownloadEngine.get(context).remove("playlist:$id")
    }

    AsyncFunction("libSearch") { q: String, downloadedOnly: Boolean -> LibraryDb.get(context).search(q, downloadedOnly) }

    AsyncFunction("libGenres") { LibraryDb.get(context).genres() }

    AsyncFunction("libLikes") { LibraryDb.get(context).likedIds() }

    // ---------- downloads ----------

    AsyncFunction("dlEnqueue") { kind: String, refId: String, title: String, coverUrl: String? ->
      DownloadEngine.get(context).enqueue(kind, refId, title, coverUrl)
    }

    /** An Audio library collection: its parts (ids, sizes) and the collection JSON for offline. */
    AsyncFunction("dlEnqueueAudio") { collectionId: String, title: String, coverUrl: String?, partIds: List<String>, sizes: List<Double>, json: String ->
      val sizeMap = partIds.zip(sizes).associate { (id, size) -> id to size.toLong() }
      DownloadEngine.get(context).enqueueAudio(collectionId, title, coverUrl, partIds, sizeMap, json)
    }

    /** A downloaded collection as the server sent it (JSON text), or null. */
    AsyncFunction("dlAudioCollection") { id: String -> LibraryDb.get(context).audioCollection(id) }

    /** Every downloaded collection (JSON texts), newest first. */
    AsyncFunction("dlAudioCollections") { LibraryDb.get(context).audioCollections() }

    AsyncFunction("dlPause") { key: String -> DownloadEngine.get(context).pause(key) }

    AsyncFunction("dlResume") { key: String -> DownloadEngine.get(context).resume(key) }

    AsyncFunction("dlRetry") { key: String -> DownloadEngine.get(context).retry(key) }

    AsyncFunction("dlRemove") { key: String -> DownloadEngine.get(context).remove(key) }

    AsyncFunction("dlPauseAll") { DownloadEngine.get(context).pauseAll() }

    AsyncFunction("dlResumeAll") { DownloadEngine.get(context).resumeAll() }

    AsyncFunction("dlAllowCellular") { DownloadEngine.get(context).allowCellularOnce() }

    AsyncFunction("dlList") { DownloadEngine.get(context).list() }

    AsyncFunction("dlStorage") { DownloadEngine.get(context).storage() }

    // ---------- offline settings ----------

    /** {connected, unmetered} right now (the same shape as onNetwork). */
    AsyncFunction("getNetwork") { networkMap(context.getSystemService(ConnectivityManager::class.java)) }

    // ---------- sound: loudness leveling, equalizer, visualizer ----------

    AsyncFunction("getAudioSettings") {
      mapOf(
        "leveling" to EnginePrefs.leveling(context),
        "eqOn" to EnginePrefs.eqOn(context),
        "eqGains" to EnginePrefs.eqGains(context).map { it.toDouble() },
        "eqPreset" to EnginePrefs.eqPreset(context),
        "autoplay" to EnginePrefs.autoplay(context),
      )
    }

    AsyncFunction("setAutoplay") { on: Boolean, promise: Promise ->
      EnginePrefs.setAutoplay(context, on)
      handler.post {
        PlaybackService.current?.autoplayChanged()
        promise.resolve(null)
      }
    }

    // ---------- Audio libraries: speed, sleep timer, saved progress ----------

    AsyncFunction("getAudioSpeed") { EnginePrefs.audioSpeed(context).toDouble() }

    /** Speed for audiobooks / radio (music stays at 1×); applies at once when one is playing. */
    AsyncFunction("setAudioSpeed") { speed: Double, promise: Promise ->
      EnginePrefs.setAudioSpeed(context, speed.toFloat())
      handler.post {
        PlaybackService.current?.applySpeed()
        promise.resolve(null)
      }
    }

    /** minutes > 0: pause after that long; -1: at the end of this part; 0: off. */
    AsyncFunction("setSleepTimer") { minutes: Int, promise: Promise ->
      withService(promise) { service, player ->
        service.setSleep(minutes)
        sendEvent(EVENT_STATE, stateMap(player))
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    /** Saved positions of these parts on the phone: {id: {positionSeconds, durationSeconds, watched, at, pending}}. */
    AsyncFunction("audioProgress") { ids: List<String> -> AudioProgress.get(context, ids) }

    /** Sends progress saved while offline (called when the app is back online). */
    AsyncFunction("audioFlush") { AudioProgress.flush(context) }

    AsyncFunction("setLeveling") { on: Boolean, promise: Promise ->
      EnginePrefs.setLeveling(context, on)
      handler.post {
        PlaybackService.current?.applyLeveling()
        promise.resolve(null)
      }
    }

    AsyncFunction("setEq") { on: Boolean, gains: List<Double>, preset: String ->
      val values = gains.map { it.toFloat() }.toFloatArray()
      EnginePrefs.setEq(context, on, values, preset)
      EqSettings.set(on, values)
    }

    /** Visualizer open/closed: the spectrum is only computed (and sent) while it's showing. */
    AsyncFunction("setSpectrum") { on: Boolean ->
      SpectrumTap.listener = if (on) ({ bands -> sendEvent(EVENT_SPECTRUM, mapOf("bands" to bands)) }) else null
      SpectrumTap.enabled = on
    }

    AsyncFunction("getOfflineSettings") {
      mapOf("offlineMode" to EnginePrefs.offlineMode(context), "wifiOnly" to EnginePrefs.wifiOnly(context))
    }

    AsyncFunction("setOfflineMode") { on: Boolean -> EnginePrefs.setOfflineMode(context, on) }

    AsyncFunction("setWifiOnly") { on: Boolean ->
      EnginePrefs.setWifiOnly(context, on)
      DownloadEngine.get(context).resumeAll()
    }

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

    AsyncFunction("stop") { promise: Promise ->
      withService(promise) { service, _ ->
        service.stopKeepingQueue()
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("resumeAfterStop") { play: Boolean, promise: Promise ->
      withService(promise) { service, _ ->
        service.resumeAfterStop(play)
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("clearQueue") { promise: Promise ->
      withService(promise) { service, player ->
        service.clearQueue()
        sendEvent(EVENT_TRACK, stateMap(player))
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

  private var networkCallback: ConnectivityManager.NetworkCallback? = null
  private var lastNetwork: Map<String, Any?>? = null

  private fun networkMap(cm: ConnectivityManager?): Map<String, Any?> {
    val caps = cm?.getNetworkCapabilities(cm.activeNetwork)
    val connected = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    return mapOf("connected" to connected, "unmetered" to (caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) == true))
  }

  /** Only when something actually changed (the callback fires often). */
  private fun sendNetwork(cm: ConnectivityManager?) {
    val now = networkMap(cm)
    if (now == lastNetwork) return
    lastNetwork = now
    sendEvent(EVENT_NETWORK, now)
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
        PlaybackService.autoplayListener = { sendEvent(EVENT_AUTOPLAY, mapOf("started" to true)) }
        PlaybackService.sleepListener = { controller?.let { sendEvent(EVENT_STATE, stateMap(it)) } }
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
      // Sleep timer: when it pauses (epoch ms) / pausing at the end of this part.
      "sleepAt" to service?.sleepAt?.takeIf { it > 0 }?.toDouble(),
      "sleepEndOfPart" to (service?.sleepEndOfItem ?: false),
      "speed" to player.playbackParameters.speed.toDouble(),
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
    private const val EVENT_AUTOPLAY = "onAutoplay"
    private const val EVENT_LIBRARY = "onLibrary"
    private const val EVENT_DOWNLOADS = "onDownloads"
    private const val EVENT_NETWORK = "onNetwork"
    private const val EVENT_SPECTRUM = "onSpectrum"
    private const val PROGRESS_INTERVAL_MS = 1000L
  }
}
