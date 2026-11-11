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
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

/**
 * Direct play: ExoPlayer reads the container itself (MKV, MP4, …) and decodes on the phone's
 * hardware decoders. Tracks the phone can't decode (often DTS / TrueHD audio) are reported with
 * `supported: false` so the app can tell the user, and later ask the server for audio-only
 * transcoding. Uses Media3's own controls for now (seek bar, audio / subtitle pickers).
 */
class KagePlayerView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  // PlayerView lays out its own children (controls show / hide); let Android measure them.
  override val shouldUseAndroidLayout = true

  private val onPlaybackState by EventDispatcher()
  private val onProgress by EventDispatcher()
  private val onTracks by EventDispatcher()
  private val onPlaybackError by EventDispatcher()

  private val playerView = PlayerView(context).apply {
    layoutParams = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    setBackgroundColor(Color.BLACK)
    setShowSubtitleButton(true)
    setShowNextButton(false)
    setShowPreviousButton(false)
    keepScreenOn = true
  }

  private var player: ExoPlayer? = null
  private var loadedUri: String? = null
  private var paused = false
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
    val exo = player ?: playerBuild(source.headers).also { player = it }
    val item = MediaItem.Builder()
      .setUri(source.uri)
      .apply { if (source.hls) setMimeType(MimeTypes.APPLICATION_M3U8) }
      .build()
    exo.setMediaItem(item, (source.startSeconds * 1000).toLong().coerceAtLeast(0))
    exo.prepare()
    exo.playWhenReady = !paused
    handler.removeCallbacks(ticker)
    handler.post(ticker)
  }

  fun pausedSet(value: Boolean) {
    paused = value
    player?.playWhenReady = !value
  }

  fun seekTo(seconds: Double) {
    player?.seekTo((seconds * 1000).toLong().coerceAtLeast(0))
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
    val renderers = DefaultRenderersFactory(context)
      // A hardware decoder that fails to start falls back to the next one (software included).
      .setEnableDecoderFallback(true)
      // Decoder extensions (an FFmpeg audio decoder for DTS / TrueHD) are picked up when added.
      .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER)
    val attributes = AudioAttributes.Builder()
      .setUsage(C.USAGE_MEDIA)
      .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
      .build()
    val exo = ExoPlayer.Builder(context, renderers)
      .setMediaSourceFactory(DefaultMediaSourceFactory(http))
      .setAudioAttributes(attributes, true)
      .setHandleAudioBecomingNoisy(true)
      .build()
    exo.addListener(object : Player.Listener {
      override fun onPlaybackStateChanged(state: Int) = stateEmit()
      override fun onIsPlayingChanged(isPlaying: Boolean) = stateEmit()
      override fun onTracksChanged(tracks: Tracks) = tracksEmit(tracks)
      override fun onPlayerError(error: PlaybackException) {
        onPlaybackError(mapOf("code" to error.errorCodeName, "message" to (error.message ?: error.errorCodeName)))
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
    onPlaybackState(mapOf("state" to state, "isPlaying" to exo.isPlaying))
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
    for (group in tracks.groups) {
      val type = when (group.type) {
        C.TRACK_TYPE_VIDEO -> "video"
        C.TRACK_TYPE_AUDIO -> "audio"
        C.TRACK_TYPE_TEXT -> "text"
        else -> continue
      }
      for (i in 0 until group.length) {
        val format = group.getTrackFormat(i)
        list.add(mapOf(
          "type" to type,
          "mimeType" to (format.sampleMimeType ?: format.containerMimeType),
          "codecs" to format.codecs,
          "language" to format.language,
          "label" to format.label,
          "channels" to if (format.channelCount > 0) format.channelCount else null,
          "width" to if (format.width > 0) format.width else null,
          "height" to if (format.height > 0) format.height else null,
          "supported" to group.isTrackSupported(i),
          "selected" to group.isTrackSelected(i),
        ))
      }
    }
    onTracks(mapOf("tracks" to list))
  }

  private companion object {
    const val PROGRESS_MS = 1000L
  }
}
