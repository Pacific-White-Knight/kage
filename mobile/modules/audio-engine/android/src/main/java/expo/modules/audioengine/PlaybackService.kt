package expo.modules.audioengine

import android.app.PendingIntent
import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSourceBitmapLoader
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.session.CacheBitmapLoader
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.MoreExecutors
import java.util.concurrent.Executors

/**
 * The one long-lived player + media session (see "Background playback and lock-screen
 * continuity" in mobile/PLAN.md):
 *
 * - The whole queue is ExoPlayer's playlist, so track changes happen here, already buffered and
 *   gapless. JS is never asked to load the next track, so it doesn't matter if the JS runtime is
 *   throttled with the screen off.
 * - The session and player are created once and never stopped or emptied between tracks. The
 *   notification and lock-screen player update in place instead of disappearing.
 * - Network failures retry with backoff, then skip to the next track inside the service.
 */
@OptIn(UnstableApi::class)
class PlaybackService : MediaLibraryService() {
  private var session: MediaLibrarySession? = null

  override fun onCreate() {
    super.onCreate()
    val dataSourceFactory = authedDataSourceFactory()
    val mediaSourceFactory = DefaultMediaSourceFactory(dataSourceFactory)
      .setLoadErrorHandlingPolicy(DefaultLoadErrorHandlingPolicy(LOAD_RETRIES))
    val player = ExoPlayer.Builder(this)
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
      .build()
    player.addListener(object : Player.Listener {
      override fun onPlayerError(error: PlaybackException) {
        skipAfterError(player)
      }
    })
    // Artwork for the notification / lock screen / Bluetooth goes through the same authed
    // data source; the server's image routes require the Bearer token.
    val bitmapLoader = CacheBitmapLoader(
      DataSourceBitmapLoader(
        MoreExecutors.listeningDecorator(Executors.newSingleThreadExecutor()),
        dataSourceFactory,
      ),
    )
    session = MediaLibrarySession.Builder(this, player, LibraryCallback())
      .setBitmapLoader(bitmapLoader)
      .setSessionActivity(launchIntent())
      .build()
    // Status-bar icon for the playback notification: the app mark instead of Media3's note.
    setMediaNotificationProvider(
      DefaultMediaNotificationProvider.Builder(this).build().apply {
        setSmallIcon(R.drawable.mn_notification_icon)
      },
    )
  }

  override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession? = session

  /** Swiping the app away keeps music playing; only an idle/paused session lets the service stop. */
  override fun onTaskRemoved(rootIntent: Intent?) {
    val player = session?.player
    if (player == null || !player.playWhenReady || player.mediaItemCount == 0 || player.playbackState == Player.STATE_ENDED) {
      stopSelf()
    }
  }

  override fun onDestroy() {
    session?.run {
      player.release()
      release()
    }
    session = null
    super.onDestroy()
  }

  private fun authedDataSourceFactory(): DataSource.Factory {
    val http = DefaultHttpDataSource.Factory()
      .setUserAgent(USER_AGENT)
      .setConnectTimeoutMs(15_000)
      .setReadTimeoutMs(20_000)
      .setAllowCrossProtocolRedirects(true)
    val authed = ResolvingDataSource.Factory(http) { spec ->
      val token = EnginePrefs.token(this)
      val isHttp = spec.uri.scheme?.startsWith("http") == true
      if (token.isNullOrEmpty() || !isHttp) spec else spec.withAdditionalHeaders(mapOf("Authorization" to "Bearer $token"))
    }
    // DefaultDataSource adds file:// and content:// (downloads, phase 3) on top of the authed HTTP source.
    return DefaultDataSource.Factory(this, authed)
  }

  /** After retries are exhausted: move on instead of stopping the whole queue. */
  private fun skipAfterError(player: ExoPlayer) {
    if (!player.hasNextMediaItem()) return
    player.seekToNextMediaItem()
    player.prepare()
  }

  private fun launchIntent(): PendingIntent {
    val intent = packageManager.getLaunchIntentForPackage(packageName) ?: Intent()
    return PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  private inner class LibraryCallback : MediaLibrarySession.Callback {
    override fun onGetLibraryRoot(
      session: MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      params: LibraryParams?,
    ): ListenableFuture<LibraryResult<MediaItem>> = Futures.immediateFuture(LibraryResult.ofItem(rootItem(), params))

    // Phase 1 fills the Android Auto browse tree (Home, Library, Downloads, Radios).
    override fun onGetChildren(
      session: MediaLibrarySession,
      browser: MediaSession.ControllerInfo,
      parentId: String,
      page: Int,
      pageSize: Int,
      params: LibraryParams?,
    ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> =
      Futures.immediateFuture(LibraryResult.ofItemList(ImmutableList.of(), params))

    /**
     * Controllers' MediaItems arrive without their URI (Media3 strips localConfiguration across
     * the process boundary), so the stream URL travels in requestMetadata.mediaUri.
     */
    override fun onAddMediaItems(
      mediaSession: MediaSession,
      controller: MediaSession.ControllerInfo,
      mediaItems: MutableList<MediaItem>,
    ): ListenableFuture<MutableList<MediaItem>> =
      Futures.immediateFuture(mediaItems.map { item -> resolveItem(item) }.toMutableList())
  }

  companion object {
    private const val LOAD_RETRIES = 6
    private const val USER_AGENT = "MediaNinja-Android"
    const val ROOT_ID = "root"

    fun resolveItem(item: MediaItem): MediaItem {
      if (item.localConfiguration != null) return item
      val uri = item.requestMetadata.mediaUri ?: return item
      return item.buildUpon().setUri(uri).build()
    }

    fun rootItem(): MediaItem = MediaItem.Builder()
      .setMediaId(ROOT_ID)
      .setMediaMetadata(
        MediaMetadata.Builder()
          .setTitle("Media Ninja")
          .setIsBrowsable(true)
          .setIsPlayable(false)
          .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
          .build(),
      )
      .build()
  }
}
