@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package expo.modules.kageplayer

import android.content.Context
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import androidx.media3.ui.SubtitleView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.Locale

/**
 * Direct play: ExoPlayer reads the container itself (MKV, MP4, …) and decodes on the phone's
 * hardware decoders, with FFmpeg (media3-ffmpeg-decoder) for audio the phone can't decode. Only the
 * picture and the subtitles are drawn here; every control is the app's own overlay
 * (src/app/(app)/play.tsx), driven through the commands below.
 *
 * Reads go through the download cache ([KageDownloads]): a downloaded file (cached under its file
 * id, `source.cacheKey`) plays from the device with no network; anything else streams. Streaming
 * never writes to that cache.
 *
 * Tracks are reported with ids "<group>:<track>" (valid until the next onTracks) and
 * `supported: false` when nothing can decode them (rare: FFmpeg covers DTS / TrueHD audio).
 */
class KagePlayerView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  // PlayerView lays out its own children (surface, subtitles); let Android measure them.
  override val shouldUseAndroidLayout = true

  private val onPlaybackState by EventDispatcher()
  private val onProgress by EventDispatcher()
  private val onTracks by EventDispatcher()
  private val onPlaybackError by EventDispatcher()
  /** The picture's first frame is on screen (per source). The app's "sound but no picture" check. */
  private val onFirstFrame by EventDispatcher()

  private val playerView = PlayerView(context).apply {
    layoutParams = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    setBackgroundColor(Color.BLACK)
    useController = false
    keepScreenOn = true
  }

  private var player: ExoPlayer? = null
  private var loadedUri: String? = null
  private var paused = false
  /** Paused by Android (audio focus lost, headphones unplugged), not by the app. */
  private var systemPaused = false
  private var speed = 1f
  private val handler = Handler(Looper.getMainLooper())
  private val ticker = object : Runnable {
    override fun run() {
      progressEmit()
      handler.postDelayed(this, PROGRESS_MS)
    }
  }

  init {
    addView(playerView)
  }

  fun sourceSet(source: VideoSource?) {
    if (source == null || source.uri.isEmpty()) {
      player?.stop()
      loadedUri = null
      return
    }
    // Props are re-sent on every render: only a new URL loads.
    if (source.uri == loadedUri) return
    loadedUri = source.uri
    systemPaused = false
    val exo = player ?: playerBuild(source.headers).also { player = it }
    val item = MediaItem.Builder()
      .setUri(source.uri)
      .apply {
        if (source.hls) {
          setMimeType(MimeTypes.APPLICATION_M3U8)
          // The server's transcode is an EVENT playlist that grows while it converts, which Media3
          // treats as live: keep normal speed instead of speeding up toward the "live edge".
          setLiveConfiguration(
            MediaItem.LiveConfiguration.Builder().setMinPlaybackSpeed(1f).setMaxPlaybackSpeed(1f).build(),
          )
        } else {
          source.cacheKey?.takeIf { it.isNotEmpty() }?.let { setCustomCacheKey(it) }
        }
      }
      .build()
    exo.setMediaItem(item, (source.startSeconds * 1000).toLong().coerceAtLeast(0))
    exo.prepare()
    exo.playWhenReady = !paused
    handler.removeCallbacks(ticker)
    handler.post(ticker)
  }

  fun pausedSet(value: Boolean) {
    paused = value
    systemPaused = false
    player?.playWhenReady = !value
  }

  fun speedSet(value: Double) {
    speed = value.toFloat().coerceIn(0.25f, 4f)
    player?.playbackParameters = PlaybackParameters(speed)
  }

  /** Fraction of the view's height to keep subtitles above (the controls, while they show). */
  fun subtitleLiftSet(value: Double) {
    playerView.subtitleView?.setBottomPaddingFraction(
      SubtitleView.DEFAULT_BOTTOM_PADDING_FRACTION + value.toFloat().coerceIn(0f, 0.6f),
    )
  }

  fun seekTo(seconds: Double) {
    player?.seekTo((seconds * 1000).toLong().coerceAtLeast(0))
    progressEmit()
  }

  /** A live stream: jump to its live edge (after a pause, say). */
  fun liveSeek() {
    player?.seekToDefaultPosition()
    progressEmit()
  }

  /** "<group>:<track>" from onTracks. */
  fun audioSelect(id: String) = trackSelect(C.TRACK_TYPE_AUDIO, id)

  /** "<group>:<track>", or null for subtitles off. */
  fun textSelect(id: String?) {
    val exo = player ?: return
    if (id == null) {
      exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
        .clearOverridesOfType(C.TRACK_TYPE_TEXT)
        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
        .build()
      return
    }
    trackSelect(C.TRACK_TYPE_TEXT, id)
  }

  private fun trackSelect(type: Int, id: String) {
    val exo = player ?: return
    val parts = id.split(":").mapNotNull { it.toIntOrNull() }
    if (parts.size != 2) return
    val group = exo.currentTracks.groups.getOrNull(parts[0]) ?: return
    if (group.type != type || parts[1] !in 0 until group.length) return
    exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
      .setTrackTypeDisabled(type, false)
      .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, parts[1]))
      .build()
  }

  fun release() {
    handler.removeCallbacks(ticker)
    playerView.player = null
    player?.release()
    player = null
    loadedUri = null
  }

  private fun playerBuild(headers: Map<String, String>): ExoPlayer {
    val http = DefaultHttpDataSource.Factory()
      .setDefaultRequestProperties(headers)
      .setAllowCrossProtocolRedirects(true)
      .setConnectTimeoutMs(15_000)
      .setReadTimeoutMs(30_000)
    // Read-only: no write sink, so streaming leaves the downloads cache alone.
    val cached = CacheDataSource.Factory()
      .setCache(KageDownloads.cache(context))
      .setUpstreamDataSourceFactory(http)
      .setCacheWriteDataSinkFactory(null)
      .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
    val renderers = DefaultRenderersFactory(context)
      // A hardware decoder that fails to start falls back to the next one (software included).
      .setEnableDecoderFallback(true)
      // The FFmpeg audio decoder (media3-ffmpeg-decoder) after the phone's own decoders: hardware
      // for AAC / AC-3 where it has them, FFmpeg for DTS / TrueHD. With every track playable, the
      // file's default audio track is picked, not the next one the phone happens to decode.
      .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
    val attributes = AudioAttributes.Builder()
      .setUsage(C.USAGE_MEDIA)
      .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
      .build()
    val exo = ExoPlayer.Builder(context, renderers)
      .setMediaSourceFactory(DefaultMediaSourceFactory(cached))
      .setAudioAttributes(attributes, true)
      .setHandleAudioBecomingNoisy(true)
      .build()
    exo.playbackParameters = PlaybackParameters(speed)
    exo.addListener(object : Player.Listener {
      override fun onPlaybackStateChanged(state: Int) = stateEmit()
      override fun onIsPlayingChanged(isPlaying: Boolean) = stateEmit()
      override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
        // Paused by Android (headphones unplugged, audio focus lost): the app's button follows,
        // told by `systemPaused`. Not by `playWhenReady` alone: a new source loads before the
        // app's "play" arrives, so its first status still reads paused.
        paused = !playWhenReady
        systemPaused = !playWhenReady && (
          reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS ||
            reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY
          )
        stateEmit()
      }
      override fun onTracksChanged(tracks: Tracks) = tracksEmit(tracks)
      override fun onRenderedFirstFrame() = onFirstFrame(mapOf<String, Any>())
      override fun onPlayerError(error: PlaybackException) {
        // A live stream paused for longer than its playlist's window: carry on from the live edge.
        if (error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) {
          exo.seekToDefaultPosition()
          exo.prepare()
          return
        }
        // The server's answer, when that's what failed (Live TV picks another way by it: 415, 409).
        var cause: Throwable? = error.cause
        var httpStatus = 0
        while (cause != null) {
          if (cause is HttpDataSource.InvalidResponseCodeException) {
            httpStatus = cause.responseCode
            break
          }
          cause = cause.cause
        }
        onPlaybackError(
          mapOf("code" to error.errorCodeName, "message" to (error.message ?: error.errorCodeName), "httpStatus" to httpStatus),
        )
      }
    })
    playerView.player = exo
    return exo
  }

  private fun stateEmit() {
    val exo = player ?: return
    val state = when (exo.playbackState) {
      Player.STATE_BUFFERING -> "buffering"
      Player.STATE_READY -> "ready"
      Player.STATE_ENDED -> "ended"
      else -> "idle"
    }
    onPlaybackState(
      mapOf("state" to state, "isPlaying" to exo.isPlaying, "playWhenReady" to exo.playWhenReady, "systemPaused" to systemPaused),
    )
  }

  private fun progressEmit() {
    val exo = player ?: return
    val duration = exo.duration
    onProgress(mapOf(
      "positionSeconds" to exo.currentPosition / 1000.0,
      "durationSeconds" to if (duration == C.TIME_UNSET) 0.0 else duration / 1000.0,
      "bufferedSeconds" to exo.bufferedPosition / 1000.0,
    ))
  }

  private fun tracksEmit(tracks: Tracks) {
    val list = mutableListOf<Map<String, Any?>>()
    tracks.groups.forEachIndexed { groupIndex, group ->
      val type = when (group.type) {
        C.TRACK_TYPE_VIDEO -> "video"
        C.TRACK_TYPE_AUDIO -> "audio"
        C.TRACK_TYPE_TEXT -> "text"
        else -> null
      } ?: return@forEachIndexed
      for (i in 0 until group.length) {
        val format = group.getTrackFormat(i)
        val language = format.language?.takeIf { it.isNotBlank() && it != C.LANGUAGE_UNDETERMINED }
        list.add(mapOf(
          "id" to "$groupIndex:$i",
          "type" to type,
          "mimeType" to (format.sampleMimeType ?: format.containerMimeType),
          "codecs" to format.codecs,
          "language" to language,
          "languageName" to language?.let { Locale.forLanguageTag(it).getDisplayLanguage(Locale.ENGLISH).ifBlank { null } },
          "label" to format.label,
          "channels" to if (format.channelCount > 0) format.channelCount else null,
          "width" to if (format.width > 0) format.width else null,
          "height" to if (format.height > 0) format.height else null,
          "forced" to (format.selectionFlags and C.SELECTION_FLAG_FORCED != 0),
          "supported" to group.isTrackSupported(i),
          "selected" to group.isTrackSelected(i),
        ))
      }
    }
    onTracks(mapOf("tracks" to list))
  }

  private companion object {
    const val PROGRESS_MS = 500L
  }
}
