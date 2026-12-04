package expo.modules.audioengine

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSourceBitmapLoader
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.session.CacheBitmapLoader
import androidx.media3.session.CommandButton
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionError
import androidx.media3.session.SessionResult
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.ListeningExecutorService
import com.google.common.util.concurrent.MoreExecutors
import org.json.JSONObject
import java.util.Collections
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * The one long-lived player + media session (see "Background playback and lock-screen
 * continuity" in kageamp/PLAN.md):
 *
 * - The whole queue is ExoPlayer's playlist, so track changes happen here, already buffered and
 *   gapless. JS is never asked to load the next track.
 * - The session and player are created once and never stopped or emptied between tracks, so the
 *   notification and lock-screen player update in place instead of disappearing.
 * - The queue is saved to disk and restored (paused) when the service starts again.
 * - Android Auto browses and starts playback through the same session (see [AutoLibrary]).
 */
@OptIn(UnstableApi::class)
class PlaybackService : MediaLibraryService() {
  private var session: MediaLibrarySession? = null
  private lateinit var player: ExoPlayer
  private lateinit var store: QueueStore
  private lateinit var reporter: PlayReporter
  private lateinit var audioReporter: AudioProgressReporter
  private lateinit var auto: AutoLibrary
  private val io: ListeningExecutorService = MoreExecutors.listeningDecorator(Executors.newFixedThreadPool(3))
  private val handler = Handler(Looper.getMainLooper())

  /** Queue order is play order: shuffle physically reorders the upcoming items (see [setShuffle]). */
  var shuffle = false
    private set

  /** What the UI shows as "Playing from …" (opaque JSON, set with the queue). */
  @Volatile
  var source: String? = null
    private set

  /** Liked track ids (for the heart button in the car and notification). */
  private val liked: MutableSet<String> = Collections.synchronizedSet(mutableSetOf())

  /** Search results per query, between the car's onSearch and onGetSearchResult calls. */
  private val searchResults = ConcurrentHashMap<String, List<MediaItem>>()

  /** Similar music: the last track the queue was topped up from (once per track). */
  private var extendedFrom: String? = null

  /** First track similar music added; reaching it tells the UI ("Playing similar music"). */
  private var autoStartId: String? = null

  /** Sleep timer: when to pause (epoch ms), or 0. */
  @Volatile
  var sleepAt = 0L
    private set

  /** Sleep timer set to "end of this part": the player pauses when the current item ends. */
  @Volatile
  var sleepEndOfItem = false
    private set

  private val sleepRunnable = Runnable {
    sleepAt = 0L
    player.pause()
    sleepListener?.invoke()
  }

  private val saveRunnable = Runnable { persist() }
  private val periodicSave = object : Runnable {
    override fun run() {
      persist()
      if (player.isPlaying) handler.postDelayed(this, SAVE_INTERVAL_MS)
    }
  }

  override fun onCreate() {
    super.onCreate()
    store = QueueStore(this)
    reporter = PlayReporter(this)
    audioReporter = AudioProgressReporter(this)
    auto = AutoLibrary(this, store)
    val dataSourceFactory = dataSourceFactory()
    val mediaSourceFactory = DefaultMediaSourceFactory(dataSourceFactory)
      .setLoadErrorHandlingPolicy(DefaultLoadErrorHandlingPolicy(LOAD_RETRIES))
    // Equalizer + visualizer tap run inside the player's audio pipeline (no extra permissions).
    EqSettings.set(EnginePrefs.eqOn(this), EnginePrefs.eqGains(this))
    val renderers = object : DefaultRenderersFactory(this) {
      override fun buildAudioSink(context: android.content.Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean): AudioSink =
        DefaultAudioSink.Builder(context)
          .setAudioProcessors(arrayOf(EqProcessor(), SpectrumTap()))
          .build()
    }
    player = ExoPlayer.Builder(this, renderers)
      .setMediaSourceFactory(mediaSourceFactory)
      .setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(C.USAGE_MEDIA)
          .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
          .build(),
        /* handleAudioFocus = */ true,
      )
      .setHandleAudioBecomingNoisy(true)
      .setWakeMode(C.WAKE_MODE_NETWORK)
      // Audiobooks / radio: the notification's and headphones' skip buttons go back 15 s, ahead 30 s.
      .setSeekBackIncrementMs(SEEK_BACK_MS)
      .setSeekForwardIncrementMs(SEEK_FORWARD_MS)
      .build()
    player.addListener(reporter)
    player.addListener(audioReporter)
    player.addListener(object : Player.Listener {
      override fun onPlayerError(error: PlaybackException) {
        skipAfterError()
      }

      override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
        applyLeveling()
        applySpeed()
        val id = mediaItem?.mediaId
        if (id != null && id == autoStartId) {
          autoStartId = null
          autoplayListener?.invoke()
        }
      }

      override fun onEvents(player: Player, events: Player.Events) {
        if (events.containsAny(
            Player.EVENT_TIMELINE_CHANGED,
            Player.EVENT_MEDIA_ITEM_TRANSITION,
            Player.EVENT_REPEAT_MODE_CHANGED,
            Player.EVENT_POSITION_DISCONTINUITY,
          )
        ) {
          persistSoon()
        }
        if (events.containsAny(Player.EVENT_MEDIA_ITEM_TRANSITION, Player.EVENT_REPEAT_MODE_CHANGED)) {
          refreshButtons()
        }
        if (events.containsAny(Player.EVENT_MEDIA_ITEM_TRANSITION, Player.EVENT_TIMELINE_CHANGED, Player.EVENT_REPEAT_MODE_CHANGED)) {
          keepPlayingSimilar()
        }
        if (events.contains(Player.EVENT_IS_PLAYING_CHANGED)) {
          persistSoon()
          handler.removeCallbacks(periodicSave)
          if (player.isPlaying) handler.postDelayed(periodicSave, SAVE_INTERVAL_MS)
        }
      }

      // Sleep timer "end of this part" did its job: back to normal.
      override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
        if (!playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM && sleepEndOfItem) {
          sleepEndOfItem = false
          player.pauseAtEndOfMediaItems = false
          sleepListener?.invoke()
        }
      }

      // A shuffle button from Android Auto or Bluetooth: apply our own shuffle instead.
      override fun onShuffleModeEnabledChanged(shuffleModeEnabled: Boolean) {
        if (!shuffleModeEnabled) return
        player.shuffleModeEnabled = false
        setShuffle(!shuffle)
      }
    })
    restore()
    applyLeveling()
    applySpeed()
    reporter.start(player)
    audioReporter.start(player)
    // Keep the phone's library copy fresh for Android Auto (the app syncs it too).
    io.execute { LibrarySync.syncIfStale(this, LIBRARY_MAX_AGE_MS) }

    // Artwork for the notification / lock screen / Bluetooth: content:// covers from
    // ArtworkProvider (which adds the token), loaded through the same data source stack.
    val bitmapLoader = CacheBitmapLoader(
      DataSourceBitmapLoader(
        MoreExecutors.listeningDecorator(Executors.newSingleThreadExecutor()),
        dataSourceFactory,
      ),
    )
    session = MediaLibrarySession.Builder(this, player, LibraryCallback())
      .setBitmapLoader(bitmapLoader)
      .setSessionActivity(launchIntent())
      .setMediaButtonPreferences(buttons())
      .build()
    loadLikes()
    // Status-bar icon for the playback notification: the app mark instead of Media3's note.
    setMediaNotificationProvider(
      DefaultMediaNotificationProvider.Builder(this).build().apply {
        setSmallIcon(R.drawable.mn_notification_icon)
      },
    )
    current = this
  }

  override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession? = session

  /** Swiping the app away keeps music playing; only an idle/paused session lets the service stop. */
  override fun onTaskRemoved(rootIntent: Intent?) {
    if (!player.playWhenReady || player.mediaItemCount == 0 || player.playbackState == Player.STATE_ENDED) {
      stopSelf()
    }
  }

  override fun onDestroy() {
    current = null
    persist()
    reporter.close()
    audioReporter.close()
    handler.removeCallbacksAndMessages(null)
    session?.run {
      player.release()
      release()
    }
    session = null
    io.shutdown()
    super.onDestroy()
  }

  // ---------- queue operations (called by AudioEngineModule on the main thread) ----------

  internal fun setQueue(tracks: List<EngineTrack>, startIndex: Int, startPositionMs: Long, play: Boolean, shuffled: Boolean, source: String?) {
    var items = tracks.mapIndexed { i, t -> t.withPos(i.toDouble()) }
    var start = startIndex.coerceIn(-1, maxOf(0, items.size - 1))
    if (shuffled && items.isNotEmpty()) {
      val first = if (start >= 0) items[start] else items.random()
      items = listOf(first) + (items - first).shuffled()
      start = 0
    }
    if (start < 0) start = 0
    shuffle = shuffled
    this.source = source
    player.setMediaItems(items.map { it.toMediaItem(this) }, start, if (shuffled) 0L else startPositionMs.coerceAtLeast(0))
    player.prepare()
    player.playWhenReady = play
    persistSoon()
  }

  /** Play next: right after the current track. In unshuffled order they also sit right after it. */
  internal fun insertNext(tracks: List<EngineTrack>) {
    if (player.mediaItemCount == 0) {
      setQueue(tracks, 0, 0, true, false, null)
      return
    }
    val index = player.currentMediaItemIndex
    val basePos = currentTrack()?.pos ?: index.toDouble()
    val items = tracks.mapIndexed { i, t -> t.withPos(basePos + (i + 1) * 1e-4).toMediaItem(this) }
    player.addMediaItems(index + 1, items)
    persistSoon()
  }

  internal fun append(tracks: List<EngineTrack>) {
    if (player.mediaItemCount == 0) {
      setQueue(tracks, 0, 0, true, false, null)
      return
    }
    val maxPos = (0 until player.mediaItemCount).maxOf { EngineTrack.fromMediaItem(player.getMediaItemAt(it)).pos }
    player.addMediaItems(tracks.mapIndexed { i, t -> t.withPos(maxPos + 1 + i).toMediaItem(this) })
    persistSoon()
  }

  // ---------- keep playing similar music ----------

  /** The setting changed: top up now if we're already on the last track. */
  internal fun autoplayChanged() {
    extendedFrom = null
    keepPlayingSimilar()
  }

  /**
   * When the last track in the queue starts (repeat off), fetch that track's radio and append it,
   * so playback carries on gaplessly instead of stopping. Runs here, so it works in the car and
   * with the app closed. Needs the server; offline mode skips it.
   */
  private fun keepPlayingSimilar() {
    if (!EnginePrefs.autoplay(this) || EnginePrefs.offlineMode(this) || !EnginePrefs.signedIn(this)) return
    if (player.repeatMode != Player.REPEAT_MODE_OFF || player.mediaItemCount == 0) return
    if (player.currentMediaItemIndex < player.mediaItemCount - 1) return
    val seed = currentTrack() ?: return
    // An audiobook / radio episode ending isn't a cue for similar music.
    if (seed.isAudio) return
    if (seed.id == extendedFrom) return
    extendedFrom = seed.id
    val have = queue().map { it.id }.toSet()
    io.execute {
      val more = try {
        val tracks = KageApi(this).getObject("/api/music/radio?type=track&id=${KageApi.enc(seed.id)}").getJSONArray("tracks")
        (0 until tracks.length()).map { tracks.getJSONObject(it) }
          .filter { it.optString("id") !in have }
          .take(AUTOPLAY_COUNT)
          .mapIndexed { i, t -> EngineTrack.fromServer(t, i.toDouble()) }
      } catch (_: Exception) {
        emptyList()
      }
      if (more.isEmpty()) return@execute
      handler.post {
        // Only if nothing changed meanwhile: still on that last track, setting still on.
        if (currentTrack()?.id != seed.id || player.currentMediaItemIndex < player.mediaItemCount - 1) return@post
        if (!EnginePrefs.autoplay(this) || player.repeatMode != Player.REPEAT_MODE_OFF) return@post
        val ended = player.playbackState == Player.STATE_ENDED
        val next = player.mediaItemCount
        autoStartId = more.first().id
        append(more)
        // The last track already finished while we fetched: carry on with the first new one.
        if (ended) {
          player.seekTo(next, 0)
          player.prepare()
          player.play()
        }
      }
    }
  }

  internal fun remove(index: Int) {
    if (index in 0 until player.mediaItemCount && index != player.currentMediaItemIndex) player.removeMediaItem(index)
  }

  internal fun move(from: Int, to: Int) {
    val count = player.mediaItemCount
    if (from in 0 until count && to in 0 until count && from != to) player.moveMediaItem(from, to)
  }

  /** Swipe-to-dismiss: stop and drop the notification, keeping the queue for Undo. */
  internal fun stopKeepingQueue() {
    player.stop()
    persistSoon()
  }

  /** Undo after a dismiss: back where it was, playing or paused. */
  internal fun resumeAfterStop(play: Boolean) {
    if (player.mediaItemCount == 0) return
    player.prepare()
    player.playWhenReady = play
  }

  /** Dismiss confirmed: forget the queue (mini player, notification and saved queue go). */
  internal fun clearQueue() {
    source = null
    shuffle = false
    player.clearMediaItems()
    store.clear()
  }

  /** Clear: everything after the current track. */
  internal fun clearUpcoming() {
    val next = player.currentMediaItemIndex + 1
    if (next < player.mediaItemCount) player.removeMediaItems(next, player.mediaItemCount)
  }

  /**
   * On: shuffles what's left. Off: puts every other track back in its original order around the
   * current one (earlier tracks before it, later ones after), like an album resuming.
   */
  internal fun setShuffle(on: Boolean) {
    if (on == shuffle) return
    shuffle = on
    refreshButtons()
    val count = player.mediaItemCount
    val index = player.currentMediaItemIndex
    if (count < 2 || index < 0) {
      persistSoon()
      return
    }
    if (on) {
      if (count - index > 2) {
        val upcoming = (index + 1 until count).map { player.getMediaItemAt(it) }.shuffled()
        player.replaceMediaItems(index + 1, count, upcoming)
      }
    } else {
      val currentPos = currentTrack()?.pos ?: 0.0
      val others = (0 until count).filter { it != index }.map { player.getMediaItemAt(it) }
        .sortedBy { EngineTrack.fromMediaItem(it).pos }
      val before = others.filter { EngineTrack.fromMediaItem(it).pos < currentPos }
      val after = others.filter { EngineTrack.fromMediaItem(it).pos >= currentPos }
      player.replaceMediaItems(index + 1, count, after)
      player.replaceMediaItems(0, index, before)
    }
    persistSoon()
  }

  internal fun setRepeat(mode: Int) {
    player.repeatMode = when (mode) {
      Player.REPEAT_MODE_ONE, Player.REPEAT_MODE_ALL -> mode
      else -> Player.REPEAT_MODE_OFF
    }
  }

  internal fun queue(): List<EngineTrack> = (0 until player.mediaItemCount).map { EngineTrack.fromMediaItem(player.getMediaItemAt(it)) }

  private fun currentTrack(): EngineTrack? = player.currentMediaItem?.let { EngineTrack.fromMediaItem(it) }

  // ---------- loudness leveling ----------

  /**
   * Turns loud tracks down to about [LEVEL_TARGET_LUFS] (never up: player volume can't exceed
   * 1.0), keeping 1 dB of headroom under the true peak. Unmeasured tracks get a typical value.
   */
  internal fun applyLeveling() {
    if (!::player.isInitialized) return
    val track = currentTrack()
    // Spoken audio has no loudness measurement: played as it is.
    if (!EnginePrefs.leveling(this) || track == null || track.isAudio) {
      player.volume = 1f
      return
    }
    val loudness = track.loudness ?: ASSUMED_LUFS
    var gainDb = minOf(LEVEL_TARGET_LUFS - loudness, 0.0)
    // Keep the true peak at least 1 dB under full scale after the gain.
    track.peak?.let { peak -> if (peak + gainDb > -1.0) gainDb = -1.0 - peak }
    gainDb = gainDb.coerceIn(-20.0, 0.0)
    player.volume = Math.pow(10.0, gainDb / 20).toFloat()
  }

  // ---------- audiobooks: speed + sleep timer ----------

  /** Audio library parts play at the chosen audiobook speed; music always at 1×. */
  internal fun applySpeed() {
    if (!::player.isInitialized) return
    val speed = if (currentTrack()?.isAudio == true) EnginePrefs.audioSpeed(this) else 1f
    if (player.playbackParameters.speed != speed) player.setPlaybackSpeed(speed)
  }

  /** minutes > 0: pause after that long; -1: at the end of this part / track; 0: off. */
  internal fun setSleep(minutes: Int) {
    handler.removeCallbacks(sleepRunnable)
    sleepAt = 0L
    sleepEndOfItem = false
    player.pauseAtEndOfMediaItems = false
    when {
      minutes > 0 -> {
        sleepAt = System.currentTimeMillis() + minutes * 60_000L
        handler.postDelayed(sleepRunnable, minutes * 60_000L)
      }
      minutes == -1 -> {
        sleepEndOfItem = true
        player.pauseAtEndOfMediaItems = true
      }
    }
  }

  // ---------- likes + car / notification buttons ----------

  /** The app changed a like: keep the heart button in step. */
  internal fun setLiked(trackId: String, on: Boolean) {
    if (on) liked.add(trackId) else liked.remove(trackId)
    io.execute { LibraryDb.get(this).setLiked(trackId, on) }
    refreshButtons()
  }

  private fun loadLikes() {
    io.execute {
      try {
        val ids = KageApi(this).getObject("/api/music/likes").getJSONArray("trackIds")
        val next = (0 until ids.length()).map { ids.getString(it) }
        synchronized(liked) {
          liked.clear()
          liked.addAll(next)
        }
        handler.post { refreshButtons() }
      } catch (_: Exception) {
        /* signed out or offline: hearts show as not liked */
      }
    }
  }

  /** Heart from the car or notification: like/unlike the current track on the server. */
  private fun toggleLike() {
    val id = currentTrack()?.id ?: return
    val on = !liked.contains(id)
    setLiked(id, on)
    likeListener?.invoke(id, on)
    io.execute {
      try {
        KageApi(this).put("/api/music/likes/${Uri.encode(id)}", JSONObject().put("liked", on))
      } catch (_: Exception) {
        handler.post {
          setLiked(id, !on)
          likeListener?.invoke(id, !on)
        }
      }
    }
  }

  private fun cycleRepeat() {
    setRepeat(
      when (player.repeatMode) {
        Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
        Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
        else -> Player.REPEAT_MODE_OFF
      },
    )
  }

  /**
   * Like, shuffle and repeat, shown by Android Auto and the media notification. For an Audio
   * library part: back 15 s and ahead 30 s instead.
   */
  private fun buttons(): List<CommandButton> {
    if (::player.isInitialized && currentTrack()?.isAudio == true) {
      val back = CommandButton.Builder(CommandButton.ICON_SKIP_BACK_15)
        .setDisplayName("Back 15 seconds")
        .setPlayerCommand(Player.COMMAND_SEEK_BACK)
        .setSlots(CommandButton.SLOT_BACK_SECONDARY, CommandButton.SLOT_OVERFLOW)
        .build()
      val forward = CommandButton.Builder(CommandButton.ICON_SKIP_FORWARD_30)
        .setDisplayName("Ahead 30 seconds")
        .setPlayerCommand(Player.COMMAND_SEEK_FORWARD)
        .setSlots(CommandButton.SLOT_FORWARD_SECONDARY, CommandButton.SLOT_OVERFLOW)
        .build()
      return listOf(back, forward)
    }
    val isLiked = currentTrack()?.id?.let { liked.contains(it) } ?: false
    val like = CommandButton.Builder(if (isLiked) CommandButton.ICON_HEART_FILLED else CommandButton.ICON_HEART_UNFILLED)
      .setDisplayName(if (isLiked) "Remove from Liked" else "Like")
      .setSessionCommand(COMMAND_LIKE)
      .setSlots(CommandButton.SLOT_FORWARD_SECONDARY, CommandButton.SLOT_OVERFLOW)
      .build()
    val shuffleButton = CommandButton.Builder(if (shuffle) CommandButton.ICON_SHUFFLE_ON else CommandButton.ICON_SHUFFLE_OFF)
      .setDisplayName(if (shuffle) "Shuffle off" else "Shuffle on")
      .setSessionCommand(COMMAND_SHUFFLE)
      .setSlots(CommandButton.SLOT_BACK_SECONDARY, CommandButton.SLOT_OVERFLOW)
      .build()
    val repeatMode = if (::player.isInitialized) player.repeatMode else Player.REPEAT_MODE_OFF
    val repeat = CommandButton.Builder(
      when (repeatMode) {
        Player.REPEAT_MODE_ALL -> CommandButton.ICON_REPEAT_ALL
        Player.REPEAT_MODE_ONE -> CommandButton.ICON_REPEAT_ONE
        else -> CommandButton.ICON_REPEAT_OFF
      },
    )
      .setDisplayName(
        when (repeatMode) {
          Player.REPEAT_MODE_ALL -> "Repeat one"
          Player.REPEAT_MODE_ONE -> "Repeat off"
          else -> "Repeat all"
        },
      )
      .setSessionCommand(COMMAND_REPEAT)
      .setSlots(CommandButton.SLOT_OVERFLOW)
      .build()
    return listOf(like, shuffleButton, repeat)
  }

  private fun refreshButtons() {
    session?.setMediaButtonPreferences(buttons())
  }

  // ---------- persistence ----------

  private fun persistSoon() {
    handler.removeCallbacks(saveRunnable)
    handler.postDelayed(saveRunnable, 800)
  }

  private fun persist() {
    if (!::player.isInitialized) return
    if (player.mediaItemCount == 0) {
      store.clear()
      return
    }
    store.save(
      QueueStore.Snapshot(
        items = queue(),
        index = player.currentMediaItemIndex,
        positionMs = player.currentPosition,
        shuffle = shuffle,
        repeatMode = player.repeatMode,
        source = source,
      ),
    )
  }

  /** Last session's queue, paused at the same spot. Not prepared until the user presses play. */
  private fun restore() {
    val saved = store.load() ?: return
    shuffle = saved.shuffle
    source = saved.source
    player.repeatMode = saved.repeatMode
    player.setMediaItems(saved.items.map { it.toMediaItem(this) }, saved.index, saved.positionMs)
    player.playWhenReady = false
  }

  // ---------- data sources ----------

  private fun dataSourceFactory(): DataSource.Factory {
    val http = DefaultHttpDataSource.Factory()
      .setUserAgent(USER_AGENT)
      .setConnectTimeoutMs(15_000)
      .setReadTimeoutMs(20_000)
      .setAllowCrossProtocolRedirects(true)
    // kageamp://track/<id> → the downloaded file when there is one, else the server's audio URL
    // (current address + streaming quality). Offline mode refuses tracks that aren't downloaded
    // (the player then skips them). The Bearer token goes on every request to our server.
    val downloads = DownloadEngine.get(this)
    return ResolvingDataSource.Factory(DefaultDataSource.Factory(this, http)) { spec ->
      val server = EnginePrefs.serverUrl(this)
      val token = EnginePrefs.token(this)
      val resolved = if (spec.uri.scheme == EngineTrack.SCHEME && spec.uri.host == EngineTrack.KIND_AUDIO) {
        // A part of an Audio library collection: its download, else the server's stream (the
        // server sends the original file, so there's no quality setting here).
        val id = spec.uri.lastPathSegment ?: ""
        val file = downloads.fileFor(id)
        when {
          file != null -> spec.withUri(Uri.fromFile(file))
          EnginePrefs.offlineMode(this) -> throw java.io.IOException("Not downloaded (offline mode)")
          server == null -> throw java.io.IOException("Not signed in")
          else -> spec.withUri(Uri.parse("$server/api/audio-library/parts/${Uri.encode(id)}/stream"))
        }
      } else if (spec.uri.scheme == EngineTrack.SCHEME && spec.uri.host == "track") {
        val id = spec.uri.lastPathSegment ?: ""
        val file = downloads.fileFor(id)
        when {
          file != null -> spec.withUri(Uri.fromFile(file))
          EnginePrefs.offlineMode(this) -> throw java.io.IOException("Not downloaded (offline mode)")
          server == null -> throw java.io.IOException("Not signed in")
          else -> {
            val quality = EnginePrefs.quality(this)
            val bitrate = when (quality) {
              EnginePrefs.QUALITY_ORIGINAL -> ""
              "aac128" -> "?format=aac&bitrate=128"
              else -> "?bitrate=$quality"
            }
            spec.withUri(Uri.parse("$server/api/audio/${Uri.encode(id)}$bitrate"))
          }
        }
      } else {
        spec
      }
      val isHttp = resolved.uri.scheme?.startsWith("http") == true
      if (token.isNullOrEmpty() || !isHttp) resolved else resolved.withAdditionalHeaders(mapOf("Authorization" to "Bearer $token"))
    }
  }

  /** After retries are exhausted: move on instead of stopping the queue (only while playing). */
  private fun skipAfterError() {
    if (!player.playWhenReady || !player.hasNextMediaItem()) return
    player.seekToNextMediaItem()
    player.prepare()
  }

  private fun launchIntent(): PendingIntent {
    val intent = packageManager.getLaunchIntentForPackage(packageName) ?: Intent()
    return PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  private inner class LibraryCallback : MediaLibrarySession.Callback {
    /** Every controller (car, notification, the app) may use our like / shuffle / repeat commands. */
    override fun onConnect(session: MediaSession, controller: MediaSession.ControllerInfo): MediaSession.ConnectionResult {
      val base = if (controller.isTrusted) {
        MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS
      } else {
        MediaSession.ConnectionResult.DEFAULT_UNTRUSTED_SESSION_AND_LIBRARY_COMMANDS
      }
      return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
        .setAvailableSessionCommands(base.buildUpon().add(COMMAND_LIKE).add(COMMAND_SHUFFLE).add(COMMAND_REPEAT).build())
        .setMediaButtonPreferences(buttons())
        .build()
    }

    override fun onCustomCommand(
      session: MediaSession,
      controller: MediaSession.ControllerInfo,
      customCommand: SessionCommand,
      args: Bundle,
    ): ListenableFuture<SessionResult> {
      when (customCommand.customAction) {
        COMMAND_LIKE.customAction -> toggleLike()
        COMMAND_SHUFFLE.customAction -> setShuffle(!shuffle)
        COMMAND_REPEAT.customAction -> cycleRepeat()
        else -> return Futures.immediateFuture(SessionResult(SessionError.ERROR_NOT_SUPPORTED))
      }
      return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
    }

    override fun onSearch(
      session: MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      query: String,
      params: LibraryParams?,
    ): ListenableFuture<LibraryResult<Void>> {
      io.execute {
        val items = try {
          auto.search(query)
        } catch (error: KageApi.NotSignedIn) {
          listOf(auto.notice(SIGN_IN_TITLE, SIGN_IN_SUB))
        } catch (error: Exception) {
          listOf(auto.notice(OFFLINE_TITLE, OFFLINE_SUB))
        }
        searchResults[query] = items
        session.notifySearchResultChanged(browser, query, items.size, params)
      }
      return Futures.immediateFuture(LibraryResult.ofVoid())
    }

    override fun onGetSearchResult(
      session: MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      query: String,
      page: Int,
      pageSize: Int,
      params: LibraryParams?,
    ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> = io.submit(Callable<LibraryResult<ImmutableList<MediaItem>>> {
      val items = searchResults[query] ?: try {
        auto.search(query)
      } catch (_: Exception) {
        emptyList()
      }
      val from = (page * pageSize).coerceIn(0, items.size)
      val to = if (pageSize <= 0) items.size else (from + pageSize).coerceAtMost(items.size)
      LibraryResult.ofItemList(ImmutableList.copyOf(items.subList(from, to)), params)
    })

    override fun onGetLibraryRoot(
      session: MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      params: LibraryParams?,
    ): ListenableFuture<LibraryResult<MediaItem>> = Futures.immediateFuture(LibraryResult.ofItem(auto.root(), params))

    override fun onGetChildren(
      session: MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      parentId: String,
      page: Int,
      pageSize: Int,
      params: LibraryParams?,
    ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> = io.submit(Callable<LibraryResult<ImmutableList<MediaItem>>> {
      // Problems show as a readable row in the car instead of a blank "something went wrong".
      val items = try {
        auto.children(parentId, page, pageSize)
      } catch (error: KageApi.NotSignedIn) {
        if (page == 0) listOf(auto.notice(SIGN_IN_TITLE, SIGN_IN_SUB)) else emptyList()
      } catch (error: Exception) {
        if (page == 0) listOf(auto.notice(OFFLINE_TITLE, OFFLINE_SUB)) else emptyList()
      }
      LibraryResult.ofItemList(ImmutableList.copyOf(items), params)
    })

    /**
     * Controllers' MediaItems arrive without their URI (Media3 strips localConfiguration across
     * the session boundary), so the stream URI travels in requestMetadata.mediaUri.
     */
    override fun onAddMediaItems(
      mediaSession: MediaSession,
      controller: MediaSession.ControllerInfo,
      mediaItems: MutableList<MediaItem>,
    ): ListenableFuture<MutableList<MediaItem>> =
      Futures.immediateFuture(mediaItems.map { item -> resolveItem(item) }.toMutableList())

    /** Android Auto plays browse ids (album/…, t/…, station/…): turn them into a real queue. */
    override fun onSetMediaItems(
      mediaSession: MediaSession,
      controller: MediaSession.ControllerInfo,
      mediaItems: MutableList<MediaItem>,
      startIndex: Int,
      startPositionMs: Long,
    ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
      val single = mediaItems.singleOrNull()
      val searchQuery = single?.requestMetadata?.searchQuery
      val isVoice = single != null && single.requestMetadata.mediaUri == null && searchQuery != null
      if (single == null || (!isVoice && (single.requestMetadata.mediaUri != null || !isBrowseId(single.mediaId)))) {
        return super.onSetMediaItems(mediaSession, controller, mediaItems, startIndex, startPositionMs)
      }
      return io.submit(Callable<MediaSession.MediaItemsWithStartPosition> {
        val resolved = if (isVoice) {
          auto.resolveSearch(searchQuery ?: "", single.requestMetadata.extras)
            ?: throw IllegalArgumentException("Nothing matches \"$searchQuery\"")
        } else {
          auto.resolve(single.mediaId) ?: throw IllegalArgumentException("Unknown item ${single.mediaId}")
        }
        val position = if (single.mediaId == AutoLibrary.CONTINUE) store.load()?.positionMs ?: 0L else 0L
        handler.post {
          shuffle = false
          source = resolved.source
          refreshButtons()
        }
        MediaSession.MediaItemsWithStartPosition(
          resolved.tracks.mapIndexed { i, t -> t.withPos(i.toDouble()).toMediaItem(this@PlaybackService) },
          resolved.startIndex,
          position,
        )
      })
    }

    /** System UI's resume card, Bluetooth play with the app closed: the saved queue. */
    override fun onPlaybackResumption(
      mediaSession: MediaSession,
      controller: MediaSession.ControllerInfo,
      isForPlayback: Boolean,
    ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
      val saved = store.load()
        ?: return Futures.immediateFailedFuture(UnsupportedOperationException("Nothing to resume"))
      return Futures.immediateFuture(
        MediaSession.MediaItemsWithStartPosition(saved.items.map { it.toMediaItem(this@PlaybackService) }, saved.index, saved.positionMs),
      )
    }
  }

  companion object {
    private const val LOAD_RETRIES = 6
    private const val SAVE_INTERVAL_MS = 15_000L
    /** Tracks added each time the queue runs out. */
    private const val AUTOPLAY_COUNT = 25
    private const val LIBRARY_MAX_AGE_MS = 30 * 60_000L
    private const val LEVEL_TARGET_LUFS = -16.0
    private const val ASSUMED_LUFS = -12.0
    private const val USER_AGENT = "KageAmp-Android"
    private const val SEEK_BACK_MS = 15_000L
    private const val SEEK_FORWARD_MS = 30_000L
    private val COMMAND_LIKE = SessionCommand("kageamp.LIKE", Bundle.EMPTY)
    private val COMMAND_SHUFFLE = SessionCommand("kageamp.SHUFFLE", Bundle.EMPTY)
    private val COMMAND_REPEAT = SessionCommand("kageamp.REPEAT", Bundle.EMPTY)
    private const val SIGN_IN_TITLE = "Sign in on your phone"
    private const val SIGN_IN_SUB = "Open KageAmp and connect to your server"
    private const val OFFLINE_TITLE = "Can't reach your server"
    private const val OFFLINE_SUB = "Check that the PC running the Kage server is on"

    /** Set by the React module: a like changed from the car or notification. Main thread. */
    @Volatile
    internal var likeListener: ((String, Boolean) -> Unit)? = null

    /** Set by the React module: the sleep timer paused playback or was used up. Main thread. */
    @Volatile
    internal var sleepListener: (() -> Unit)? = null

    /** Set by the React module: playback moved on into similar music. Main thread. */
    @Volatile
    internal var autoplayListener: (() -> Unit)? = null

    /** The running service (same process as the React module), or null. Main thread only. */
    @Volatile
    internal var current: PlaybackService? = null
      private set

    fun resolveItem(item: MediaItem): MediaItem {
      if (item.localConfiguration != null) return item
      val uri = item.requestMetadata.mediaUri ?: return item
      return item.buildUpon().setUri(uri).build()
    }

    private fun isBrowseId(id: String) = id == AutoLibrary.CONTINUE || id.contains('/')
  }
}
